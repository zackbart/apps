export const D1_BOOKMARK_COOKIE = "read_the_bible_d1_bookmark";

export type D1SessionStart = "replica-ok" | "primary";
export type D1Executor = Pick<D1DatabaseSession, "prepare" | "batch">;

type D1Trace = {
  calls: number;
  statements: number;
  waitMs: number;
  activeWaits: number;
  activeWaitStartedAt: number | null;
  operationFailed: boolean;
  sqlMs: number;
  measuredStatements: number;
  primaryStatements: number;
  regions: Set<string>;
};

const now = (): number => performance.now();
const rounded = (value: number): string => Math.max(0, value).toFixed(1);

const usableBookmark = (value: string): string | null => (
  value.length > 0 && value.length <= 1_024 && !/[\u0000-\u001f\u007f]/.test(value)
    ? value
    : null
);

const cookieValue = (request: Request): string | null => {
  const match = request.headers.get("cookie")?.match(
    new RegExp(`(?:^|;\\s*)${D1_BOOKMARK_COOKIE}=([^;]+)`),
  );
  if (!match) return null;
  try {
    const value = decodeURIComponent(match[1]);
    // Bookmarks are opaque. Bound their cookie footprint and reject control
    // characters without depending on Cloudflare's current bookmark format.
    return usableBookmark(value);
  } catch {
    return null;
  }
};

const bookmarkCookie = (bookmark: string, request: Request): string => {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `${D1_BOOKMARK_COOKIE}=${encodeURIComponent(bookmark)}; Path=/; Max-Age=3600; HttpOnly; SameSite=Lax${secure}`;
};

export const clearD1BookmarkCookie = (request: Request): string => {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `${D1_BOOKMARK_COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax${secure}`;
};

const resultMeta = (value: unknown): D1Meta | null => {
  if (!value || typeof value !== "object" || !("meta" in value)) return null;
  return (value as { meta: D1Meta }).meta;
};

const recordResult = (trace: D1Trace, value: unknown): void => {
  const values = Array.isArray(value) ? value : [value];
  for (const result of values) {
    const meta = resultMeta(result);
    if (!meta) continue;
    const sqlDuration = meta.timings?.sql_duration_ms ?? meta.duration;
    if (typeof sqlDuration === "number" && Number.isFinite(sqlDuration)) trace.sqlMs += sqlDuration;
    if (typeof meta.served_by_primary === "boolean") {
      trace.measuredStatements += 1;
      if (meta.served_by_primary) trace.primaryStatements += 1;
    }
    if (typeof meta.served_by_region === "string" && /^[A-Z]{2,8}$/.test(meta.served_by_region)) {
      trace.regions.add(meta.served_by_region);
    }
  }
};

const instrumentSession = (session: D1DatabaseSession, trace: D1Trace): D1Executor => {
  const originals = new WeakMap<object, D1PreparedStatement>();

  const timed = async <T>(statements: number, operation: () => Promise<T>): Promise<T> => {
    trace.calls += 1;
    trace.statements += statements;
    const started = now();
    if (trace.activeWaits === 0) trace.activeWaitStartedAt = started;
    trace.activeWaits += 1;
    try {
      const result = await operation();
      recordResult(trace, result);
      return result;
    } catch (error) {
      trace.operationFailed = true;
      throw error;
    } finally {
      trace.activeWaits -= 1;
      if (trace.activeWaits === 0) {
        trace.waitMs += now() - (trace.activeWaitStartedAt ?? started);
        trace.activeWaitStartedAt = null;
      }
    }
  };

  const wrapStatement = (statement: D1PreparedStatement): D1PreparedStatement => {
    const wrapped = new Proxy(statement, {
      get(target, property) {
        if (property === "bind") {
          return (...values: unknown[]) => wrapStatement(target.bind(...values));
        }
        if (property === "first" || property === "run" || property === "all" || property === "raw") {
          const method = target[property] as (...args: unknown[]) => Promise<unknown>;
          return (...args: unknown[]) => timed(1, () => method.apply(target, args));
        }
        const value = Reflect.get(target, property, target) as unknown;
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    originals.set(wrapped, statement);
    return wrapped;
  };

  return {
    prepare: (query: string) => wrapStatement(session.prepare(query)),
    batch: <T = unknown>(statements: D1PreparedStatement[]) => timed(
      statements.length,
      () => session.batch<T>(statements.map((statement) => originals.get(statement) ?? statement)),
    ),
  };
};

const serverTiming = (trace: D1Trace, totalMs: number): string => {
  const description = `${trace.calls} calls / ${trace.statements} statements`;
  const metrics = [
    `app;dur=${rounded(totalMs)}`,
    `d1;dur=${rounded(trace.waitMs)};desc="${description}"`,
    `d1-sql;dur=${rounded(trace.sqlMs)}`,
    `worker;dur=${rounded(totalMs - trace.waitMs)}`,
  ];
  if (trace.measuredStatements > 0) {
    metrics.push(`d1-primary;desc="${trace.primaryStatements}/${trace.measuredStatements} statements"`);
  }
  if (trace.regions.size > 0) {
    metrics.push(`d1-region;desc="${[...trace.regions].sort().join("+")}"`);
  }
  return metrics.join(", ");
};

/**
 * Run one HTTP request through one D1 Session, preserving every existing
 * `batch()` boundary. A bookmark from the prior request provides monotonic
 * reads/read-your-writes; first-time mutations start on primary.
 */
export async function withD1Session(
  request: Request,
  database: D1Database,
  start: D1SessionStart,
  handle: (database: D1Executor) => Promise<Response>,
): Promise<Response> {
  const priorBookmark = cookieValue(request);
  const fallback = start === "primary" ? "first-primary" : "first-unconstrained";
  // Mutations must read current primary state before computing a guarded D1
  // batch. A prior bookmark is only a lower bound and may still be served by a
  // lagging replica, so it is useful only for replica-eligible requests.
  const constraint = start === "primary" ? "first-primary" : priorBookmark ?? fallback;
  let session: D1DatabaseSession;
  try {
    session = database.withSession(constraint);
  } catch (error) {
    // A hand-edited or corrupted cookie must not permanently brick the app.
    // Never retry a handler: a request may contain writes. Falling back is
    // safe only here, before the Session has executed any query.
    if (start === "primary" || !priorBookmark) throw error;
    session = database.withSession(fallback);
  }
  const trace: D1Trace = {
    calls: 0,
    statements: 0,
    waitMs: 0,
    activeWaits: 0,
    activeWaitStartedAt: null,
    operationFailed: false,
    sqlMs: 0,
    measuredStatements: 0,
    primaryStatements: 0,
    regions: new Set(),
  };
  const started = now();
  let response: Response;
  try {
    response = await handle(instrumentSession(session, trace));
  } catch {
    // A successful operation may already have advanced the bookmark before
    // later response construction, D1 work, or an external service fails.
    console.error("D1-backed request failed.");
    response = Response.json({ error: "The request could not be completed." }, {
      status: 500,
      headers: { "cache-control": "no-store" },
    });
  }
  const headers = new Headers(response.headers);
  let bookmark: string | null = null;
  try {
    const candidate = session.getBookmark();
    bookmark = candidate === null ? null : usableBookmark(candidate);
  } catch {
    // Diagnostics and bookmark persistence cannot replace the route response.
  }
  if (bookmark && (!trace.operationFailed || bookmark !== priorBookmark)) {
    headers.append("set-cookie", bookmarkCookie(bookmark, request));
  } else if (trace.operationFailed && priorBookmark) {
    // An asynchronously rejected operation can leave the Session reporting
    // the same unusable bookmark. Do not retry the handler: it may have made
    // writes before failing. Expire the stale continuity token so the next
    // request can start from the route's safe fallback constraint.
    headers.append("set-cookie", clearD1BookmarkCookie(request));
  }
  headers.set("server-timing", serverTiming(trace, now() - started));
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
