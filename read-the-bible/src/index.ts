import { passageSources, passageReference, passageEdition, type SourceSlice } from "./passages";
import { completionEmail, readingEmail, type EmailContentPreference, type FontPreference } from "./email";
import { audioForTranslation, type AudioChapter } from "./audio";
import { audioCorpusStatus, preconditionStatus, serveAudio } from "./audio-storage";
import { kindleDocument } from "./kindle";
import { calendarDaysBetween, selectPlanDay, selectTrackEntry } from "./plan-engine";
import {
  HORNER_PLAN,
  PLAN_CATALOG,
  publishedPlanById,
  planById,
  type PlanTrack,
  type ReadingPlan,
} from "./plan";
import { decodeBase64Url, sendPush, type PushSubscriptionRecord, type VapidKeys } from "./push";
import { TRANSLATIONS, TRANSLATION_IDS, type TranslationPreference } from "./translations";
import { recordReadingReady, type RumEnv } from "./rum";
import { analyticsConfig, isAnalyticsProxyPath, proxyAnalytics, type AnalyticsEnv } from "./analytics";
import {
  clearD1BookmarkCookie,
  withD1Session,
  type D1Executor,
  type D1SessionStart,
} from "./d1-session";

interface Bindings extends RumEnv, AnalyticsEnv {
  AUDIO: R2Bucket;
  TEXTS: R2Bucket;
  ASSETS: Fetcher;
  EMAIL?: {
    send(message: {
      to: string;
      // The Email Service accepts a bare address or an addressed pair. Reader
      // mail goes out as the pair so the inbox shows a name and not an address.
      from: string | { email: string; name?: string };
      subject: string;
      text: string;
      html: string;
      attachments?: Array<{
        content: ArrayBuffer;
        filename: string;
        type: string;
        disposition: "attachment";
      }>;
    }): Promise<{ messageId: string }>;
  };
  EMAIL_FROM?: string;
  KINDLE_EMAIL_FROM?: string;
  APP_URL?: string;
  // Preview-only override for the verified #43 BSB stage. Production omits it
  // and therefore reads the canonical `bsb/` keys exactly as before.
  BSB_AUDIO_R2_PREFIX?: string;
  // The public half is a var (the browser has to be handed it to subscribe at
  // all); the private half is a secret. Without both, push is simply off.
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  // "1" turns on the /api/debug endpoints and, through them, the debug menu.
  // Set only in .dev.vars — never on production.
  DEBUG_TOOLS?: string;
}

interface Env extends Bindings {
  DB: D1Database;
}

interface RequestEnv extends Bindings {
  // Request handlers intentionally see only the APIs supported by a Session.
  // Cron keeps the complete D1 binding through Env.
  DB: D1Executor;
}

type ProgressRow = {
  list_id: number;
  position: number;
  anchor_date: string | null;
  completed_count?: number;
};

type PlanProgressRow = {
  track_id: string;
  position: number;
  anchor_date: string | null;
  completed_count: number;
};

type PlanPacing = "calendar" | "manual";

type PlanCheckRow = {
  set_position: number;
  track_id: string;
  position: number;
  book_code: string;
  chapter: number;
};

type ReaderPlanRow = {
  plan_id: string;
  status: "active" | "paused" | "finished";
  started_on: string;
  day_position: number;
  anchor_date: string | null;
  completed_on: string | null;
  pacing: PlanPacing;
};

type ActivePlanState = {
  plan: ReadingPlan;
  row: ReaderPlanRow;
  progress: PlanProgressRow[];
  checks: PlanCheckRow[];
};

type VerseRow = {
  verse: number;
  text: string;
};

type ReaderProfile = {
  id: string;
  email: string | null;
  emails_enabled: number;
  font_preference: FontPreference;
  translation_preference: TranslationPreference;
  email_content_preference: EmailContentPreference;
  kindle_enabled: number;
  kindle_sender_confirmed: number;
  time_zone: string;
  delivery_hour: number;
  active_plan_id: string | null;
  plan_revision: number;
  plan_write_token: string | null;
  plan_switch_epoch: number;
  onboarding: "seen" | "completed" | "skipped" | null;
  kindle_address_count?: number;
  push_subscription_count?: number;
};

type EmailReader = {
  id: string;
  email: string;
  font_preference: FontPreference;
  translation_preference: TranslationPreference;
  email_content_preference: EmailContentPreference;
  time_zone: string;
  delivery_hour: number;
  last_emailed_on: string | null;
};

type CompletionReader = EmailReader & { reader_id: string; plan_id: string; plan_revision: number };

type KindleTarget = {
  id: string;
  reader_id: string;
  kindle_email: string;
  translation_preference: TranslationPreference;
  time_zone: string;
  delivery_hour: number;
  last_kindle_emailed_on: string | null;
};

// One row of push_subscriptions joined to the schedule of the reader who owns
// it. `id` is the subscription's, not the reader's: two devices are two
// deliveries, tracked apart.
type PushTarget = PushSubscriptionRecord & {
  id: string;
  reader_id: string;
  time_zone: string;
  delivery_hour: number;
  last_pushed_on: string | null;
};

type Reading = {
  listId: number;
  listName: string;
  listLength: number;
  planId: string;
  trackId: string;
  trackName: string;
  position: number;
  reference: string;
  bookCode: string;
  chapter: number;
  sources?: readonly SourceSlice[];
  editionName?: string;
  verses: VerseRow[];
  audio: AudioChapter | null;
};

const READER_COOKIE = "read_the_bible_reader";
const DEFAULT_TIME_ZONE = "America/Los_Angeles";
// The furthest-ahead zone on earth (UTC+14). Its date is the widest possible
// "today", which the delivery query uses to pre-filter before the exact
// per-reader test runs in JS.
const MAX_AHEAD_ZONE = "Pacific/Kiritimati";
const FONT_PREFERENCES = new Set<FontPreference>(["lexend", "crimson-pro", "lora", "eb-garamond", "cardo"]);
// The reading face for anyone who has not chosen one. Set explicitly on insert
// because migration 0003 still carries 'lexend' as the column default and
// SQLite cannot alter it in place.
const DEFAULT_FONT: FontPreference = "crimson-pro";
// The translation a reader gets before they have chosen one. Like the font,
// this is set explicitly on insert rather than by the column default, which
// migration 0004 froze at 'bsb' and SQLite cannot alter in place. Readers who
// already have a row keep whatever it holds — a default is for people who have
// not chosen, not a reason to change what anyone is reading.
const DEFAULT_TRANSLATION: TranslationPreference = "esv";
const TRANSLATION_PREFERENCES = new Set<TranslationPreference>(TRANSLATION_IDS);
const EMAIL_CONTENT_PREFERENCES = new Set<EmailContentPreference>(["link", "full"]);
const MAX_KINDLE_ADDRESSES = 3;
const HASHED_ASSET_CACHE = "public, max-age=31536000, immutable";

// `_headers` cannot vary by response status. Applying a year-long immutable
// header there also applies it to a transient 404 while a new asset release is
// propagating, which can pin that miss in an edge or browser cache long after
// the bytes arrive. Hashed assets run through this small gateway instead: good
// content keeps the immutable cache contract, while every failure is explicitly
// uncacheable. A missing release asset is temporary infrastructure failure, not
// a permanent URL miss, so expose it as retryable 503 rather than cacheable 404.
export async function serveHashedAsset(request: Request, assets: Pick<Fetcher, "fetch">): Promise<Response> {
  const response = await assets.fetch(request);
  const headers = new Headers(response.headers);
  // A conditional request may legitimately return 304. It still proves the
  // hashed object exists and must preserve the cache metadata for the body the
  // browser already holds.
  if (response.ok || response.status === 304) {
    headers.set("cache-control", HASHED_ASSET_CACHE);
    headers.set("cdn-cache-control", HASHED_ASSET_CACHE);
  } else {
    headers.set("cache-control", "no-store");
    headers.set("cdn-cache-control", "no-store");
    headers.delete("expires");
  }
  if (response.status === 404) headers.set("retry-after", "1");
  return new Response(response.body, {
    status: response.status === 404 ? 503 : response.status,
    statusText: response.status === 404 ? "Service Unavailable" : response.statusText,
    headers,
  });
}

export const corpusObjects = (bucket: R2Bucket) => ({
  async fetch(request: Request): Promise<Response> {
    const name = new URL(request.url).pathname.slice("/offline/corpora/".length);
    if (!name || name.includes("/")) return new Response(null, { status: 404 });
    let object: R2ObjectBody | null;
    try {
      object = await bucket.get(`corpora/${name}`);
    } catch {
      return new Response(null, { status: 503, headers: { "retry-after": "1" } });
    }
    if (!object) return new Response(null, { status: 404 });
    const headers = new Headers({ "content-type": "application/gzip", etag: object.httpEtag });
    const precondition = preconditionStatus(request, object);
    if (precondition || request.method === "HEAD") {
      await object.body.cancel();
      if (precondition) return new Response(null, { status: precondition, headers });
    }
    headers.set("content-length", String(object.size));
    return new Response(request.method === "HEAD" ? null : object.body, { headers });
  },
});

export async function serveAppleAssociation(request: Request, assets: Fetcher): Promise<Response> {
  const response = await assets.fetch(request);
  const headers = new Headers(response.headers);
  if (response.ok) {
    headers.set("content-type", "application/json; charset=utf-8");
    headers.set("cache-control", "public, max-age=3600");
  } else {
    headers.set("cache-control", "no-store");
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

const json = (body: unknown, init: ResponseInit = {}): Response => {
  const headers = new Headers(init.headers);
  headers.set("cache-control", "private, no-store");
  return Response.json(body, { ...init, headers });
};

const readCookie = (request: Request, name: string): string | null => {
  const match = request.headers.get("cookie")?.match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
  return match ? decodeURIComponent(match[1]) : null;
};

const readerId = (request: Request): { id: string; isNew: boolean } => {
  const existing = readCookie(request, READER_COOKIE);
  return existing && /^[0-9a-f-]{36}$/i.test(existing)
    ? { id: existing, isNew: false }
    : { id: crypto.randomUUID(), isNew: true };
};

const cookieHeader = (id: string, request: Request): string => {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `${READER_COOKIE}=${encodeURIComponent(id)}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax${secure}`;
};

const DATE_LABEL = new Intl.DateTimeFormat("en-US", {
  month: "long",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});

// Constructing an Intl.DateTimeFormat is expensive and the cron needs one per
// reader zone, so formatters are memoized for the lifetime of the isolate.
const zoneFormatters = new Map<string, Intl.DateTimeFormat>();

const zoneFormatter = (timeZone: string): Intl.DateTimeFormat => {
  let formatter = zoneFormatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      hourCycle: "h23",
    });
    zoneFormatters.set(timeZone, formatter);
  }
  return formatter;
};

// Intl is the source of truth for which zones exist: an unknown identifier
// makes the constructor throw, so no zone list has to be shipped or maintained.
const normalizeTimeZone = (value: unknown): string | null => {
  if (typeof value !== "string" || value.length === 0 || value.length > 64) return null;
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone: value }).resolvedOptions().timeZone;
  } catch {
    return null;
  }
};

const dateParts = (timeZone: string, timestamp: number): Record<string, string> => Object.fromEntries(
  zoneFormatter(timeZone).formatToParts(new Date(timestamp)).map((part) => [part.type, part.value]),
);

const localDate = (timeZone = DEFAULT_TIME_ZONE, timestamp = Date.now()): string => {
  const parts = dateParts(timeZone, timestamp);
  return `${parts.year}-${parts.month}-${parts.day}`;
};

const localHour = (timeZone: string, timestamp: number): number => Number(dateParts(timeZone, timestamp).hour);

const dateLabel = (date: string): string => DATE_LABEL.format(new Date(`${date}T00:00:00Z`));

const addCalendarDays = (date: string, amount: number): string => {
  const [year, month, day] = date.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + amount)).toISOString().slice(0, 10);
};

const signedCalendarDaysBetween = (from: string, to: string): number => {
  const [fromYear, fromMonth, fromDay] = from.split("-").map(Number);
  const [toYear, toMonth, toDay] = to.split("-").map(Number);
  return Math.round(
    (Date.UTC(toYear, toMonth - 1, toDay) - Date.UTC(fromYear, fromMonth - 1, fromDay))
      / 86_400_000,
  );
};

class PlanStateError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status = 409,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "PlanStateError";
  }
}

const planError = (
  code: string,
  message: string,
  status = 409,
  details?: Record<string, unknown>,
): Response => json({ error: message, code, ...(details ? { details } : {}) }, { status });

const responseForPlanError = (error: unknown): Response | null => error instanceof PlanStateError
  ? planError(error.code, error.message, error.status, error.details)
  : null;

const planErrorResponse = (error: unknown): Response => {
  const response = responseForPlanError(error);
  if (response) return response;
  throw error;
};

async function ensureReader(db: D1Executor, id: string): Promise<D1Result[]> {
  // The reader insert's migration trigger creates only the default Horner plan.
  // Existing readers on another plan are intentionally left alone; active-plan
  // repair below never fabricates Horner state for them.
  const creationToken = `reader-create:${crypto.randomUUID()}`;
  const today = localDate(DEFAULT_TIME_ZONE);
  return db.batch([
    db.prepare(
      `INSERT OR IGNORE INTO readers (
         id, emails_enabled, font_preference, translation_preference, plan_write_token
       ) VALUES (?, 0, ?, ?, ?)`,
    ).bind(id, DEFAULT_FONT, DEFAULT_TRANSLATION, creationToken),
    // 0014 derives started_on from a UTC timestamp. The request-specific token
    // makes this local-date correction part of the same atomic creation batch
    // and harmless when the reader already exists.
    db.prepare(
      `UPDATE reader_plans SET started_on = ?
       WHERE reader_id = ? AND plan_id = 'horner'
         AND EXISTS (
           SELECT 1 FROM readers r WHERE r.id = ? AND r.plan_write_token = ?
         )`,
    ).bind(today, id, id, creationToken),
    db.prepare(
      "UPDATE readers SET plan_write_token = NULL WHERE id = ? AND plan_write_token = ?",
    ).bind(id, creationToken),
  ]);
}

// Every track starts together, but using the least elapsed track keeps the
// boundary honest for older or repaired profiles whose anchors may differ.
// No adjustment may put even one track before the point the reader chose.
const rewindAvailable = (progress: readonly PlanProgressRow[], today: string): number => progress.length === 0
  ? 0
  : Math.max(0, Math.min(
    ...progress.map((row) => calendarDaysBetween(row.anchor_date ?? today, today)),
  ));

const legacyListId = (track: PlanTrack): number => {
  if (track.legacyListId === undefined) throw new Error(`Horner track ${track.id} has no legacy list ID`);
  return track.legacyListId;
};

const READER_SQL = `SELECT id, email, emails_enabled, font_preference, translation_preference,
                           kindle_enabled, kindle_sender_confirmed, email_content_preference,
                           time_zone, delivery_hour, active_plan_id, plan_revision,
                           plan_write_token, plan_switch_epoch, onboarding,
                           (SELECT COUNT(*) FROM kindle_addresses ka WHERE ka.reader_id = readers.id) AS kindle_address_count,
                           (SELECT COUNT(*) FROM push_subscriptions ps WHERE ps.reader_id = readers.id) AS push_subscription_count
                    FROM readers WHERE id = ?`;
const PLAN_ROWS_SQL = `SELECT plan_id, status, started_on, day_position, anchor_date, completed_on, pacing
                       FROM reader_plans
                       WHERE reader_id = ?
                       ORDER BY plan_id`;
const ACTIVE_PROGRESS_SQL = `SELECT track_id, position, anchor_date, completed_count
                             FROM reader_plan_progress
                             WHERE reader_id = ?
                               AND plan_id = (SELECT active_plan_id FROM readers WHERE id = ?)
                             ORDER BY track_id`;
const LEGACY_PROGRESS_SQL = `SELECT list_id, position, anchor_date, completed_count
                             FROM progress WHERE reader_id = ? ORDER BY list_id`;
const ACTIVE_CHECKS_SQL = `SELECT set_position, track_id, position, book_code, chapter
                           FROM reader_plan_checks
                           WHERE reader_id = ?
                             AND plan_id = (SELECT active_plan_id FROM readers WHERE id = ?)
                             AND set_position = (
                               SELECT day_position FROM reader_plans
                               WHERE reader_id = ?
                                 AND plan_id = (SELECT active_plan_id FROM readers WHERE id = ?)
                             )
                           ORDER BY track_id, position, book_code, chapter`;

type ReaderState = {
  profile: ReaderProfile;
  active: ActivePlanState | null;
  planRows: ReaderPlanRow[];
  today: string;
};

type RawReaderState = {
  profile: ReaderProfile | null;
  planRows: ReaderPlanRow[];
  progress: PlanProgressRow[];
  legacy: ProgressRow[];
  checks: PlanCheckRow[];
};

const loadRawReaderState = async (db: D1Executor, id: string): Promise<RawReaderState> => {
  const [profileResult, plansResult, progressResult, legacyResult, checksResult] = await db.batch([
    db.prepare(READER_SQL).bind(id),
    db.prepare(PLAN_ROWS_SQL).bind(id),
    db.prepare(ACTIVE_PROGRESS_SQL).bind(id, id),
    db.prepare(LEGACY_PROGRESS_SQL).bind(id),
    db.prepare(ACTIVE_CHECKS_SQL).bind(id, id, id, id),
  ]);
  return {
    profile: (profileResult.results[0] as ReaderProfile | undefined) ?? null,
    planRows: plansResult.results as ReaderPlanRow[],
    progress: progressResult.results as PlanProgressRow[],
    legacy: legacyResult.results as ProgressRow[],
    checks: checksResult.results as PlanCheckRow[],
  };
};

const validStoredPosition = (track: PlanTrack, value: number): boolean =>
  Number.isInteger(value) && value >= 0 && value < track.entries.length;

const validIsoDate = (value: string): boolean => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const normalized = new Date(Date.UTC(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]),
  )).toISOString().slice(0, 10);
  return normalized === value;
};

const validAnchorDate = (value: string, today: string): boolean =>
  value <= today && validIsoDate(value);

const validateCatalogPlanRows = (planRows: readonly ReaderPlanRow[], today: string): void => {
  for (const row of planRows) {
    const plan = planById(row.plan_id);
    if (!plan) continue;
    const validStatus = row.status === "active" || row.status === "paused" || row.status === "finished";
    const validPacing = row.pacing === "calendar" || row.pacing === "manual";
    const validDay = Number.isInteger(row.day_position)
      && row.day_position >= 0
      && (plan.kind === "repeat" || row.day_position < plan.totalDays);
    // SQLite's date('now') in the expand migration can be ahead of a reader's
    // local date around midnight; format is invariant, ordering is not.
    const validStartedOn = validIsoDate(row.started_on);
    const validDormantAnchor = row.status === "active"
      || (row.anchor_date !== null && validAnchorDate(row.anchor_date, today));
    const validCompletion = row.status === "finished"
      ? plan.kind === "finite"
        && row.day_position === plan.totalDays - 1
        && row.completed_on !== null
        && validAnchorDate(row.completed_on, today)
      : row.completed_on === null;
    if (!validStatus || !validPacing || !validDay || !validStartedOn || !validDormantAnchor || !validCompletion) {
      throw new PlanStateError(
        "malformed_progress",
        "A saved reading plan contains invalid catalog state.",
        409,
        { planId: row.plan_id, status: row.status },
      );
    }
  }
};

async function repairActivePlanState(
  db: D1Executor,
  id: string,
  today: string,
  state: RawReaderState,
): Promise<boolean> {
  const activePlanId = state.profile?.active_plan_id ?? null;
  const activeRows = state.planRows.filter(({ status }) => status === "active");
  if (activePlanId === null) {
    if (activeRows.length > 0) {
      throw new PlanStateError(
        "inconsistent_plan_state",
        "This profile has an active plan row but no active plan pointer.",
      );
    }
    return false;
  }

  const plan = planById(activePlanId);
  if (!plan) {
    throw new PlanStateError(
      "unknown_active_plan",
      "This profile refers to a reading plan that is not in the published catalog.",
      409,
      { planId: activePlanId },
    );
  }
  if (activeRows.some(({ plan_id }) => plan_id !== activePlanId)) {
    throw new PlanStateError(
      "inconsistent_plan_state",
      "This profile has conflicting active reading plans.",
    );
  }

  const pointerRow = state.planRows.find(({ plan_id }) => plan_id === activePlanId);
  if (pointerRow && pointerRow.status !== "active") {
    throw new PlanStateError(
      "inconsistent_plan_state",
      "The active plan pointer refers to a plan that is not active.",
      409,
      { planId: activePlanId, status: pointerRow.status },
    );
  }
  if (
    pointerRow
    && (
      !Number.isInteger(pointerRow.day_position)
      || pointerRow.day_position < 0
      || (pointerRow.anchor_date !== null && !validAnchorDate(pointerRow.anchor_date, today))
    )
  ) {
    throw new PlanStateError(
      "malformed_progress",
      "The active plan contains an invalid day position or anchor.",
      409,
      { planId: activePlanId },
    );
  }
  const progressByTrack = new Map<string, PlanProgressRow>();
  for (const row of state.progress) {
    if (progressByTrack.has(row.track_id) || !plan.tracks.some(({ id: trackId }) => trackId === row.track_id)) {
      throw new PlanStateError(
        "malformed_progress",
        "The active plan contains progress for an unknown or duplicate track.",
        409,
        { planId: plan.id, trackId: row.track_id },
      );
    }
    progressByTrack.set(row.track_id, row);
  }

  const legacyById = new Map(state.legacy.map((row) => [row.list_id, row]));
  // A missing Horner plan row can coexist with complete legacy progress after
  // a partial migration/repair. Reconstruct the same origin-based plan clock
  // as 0014: the latest track anchor is the minimum elapsed reading day.
  // Missing or null legacy tracks repair at today, so a partial legacy set
  // never invents elapsed plan history for newly created tracks.
  const missingPlanAnchor = !pointerRow && plan.id === HORNER_PLAN.id
    ? plan.tracks.reduce((latest, track) => {
      const storedAnchor = track.legacyListId === undefined
        ? null
        : legacyById.get(track.legacyListId)?.anchor_date ?? null;
      if (storedAnchor !== null && !validAnchorDate(storedAnchor, today)) {
        throw new PlanStateError(
          "malformed_progress",
          "The active plan contains an invalid legacy track anchor.",
          409,
          { planId: plan.id, trackId: track.id },
        );
      }
      const legacyAnchor = storedAnchor ?? today;
      return legacyAnchor > latest ? legacyAnchor : latest;
    }, "0000-00-00")
    : today;
  const effectivePlanDay = pointerRow
    ? pointerRow.day_position + calendarDaysBetween(pointerRow.anchor_date ?? today, today)
    : calendarDaysBetween(missingPlanAnchor, today);
  const planAnchorMissing = pointerRow?.anchor_date === null;
  const statements: D1PreparedStatement[] = [];
  const revision = state.profile!.plan_revision;
  const timeZone = state.profile!.time_zone;
  const writeToken = crypto.randomUUID();
  const activeGuard = `EXISTS (
    SELECT 1 FROM readers r
    JOIN reader_plans rp ON rp.reader_id = r.id AND rp.plan_id = r.active_plan_id
    WHERE r.id = ? AND r.active_plan_id = ? AND r.plan_revision = ?
      AND r.time_zone = ? AND r.plan_write_token = ? AND rp.status = 'active'
  )`;
  if (!pointerRow) {
    statements.push(db.prepare(
      `INSERT INTO reader_plans (
         reader_id, plan_id, status, started_on, day_position, anchor_date, completed_on, updated_at
       )
       SELECT ?, ?, 'active', ?, 0, ?, NULL, CURRENT_TIMESTAMP
       WHERE EXISTS (
         SELECT 1 FROM readers r WHERE r.id = ? AND r.active_plan_id = ?
           AND r.plan_revision = ? AND r.time_zone = ? AND r.plan_write_token = ?
       ) AND NOT EXISTS (
         SELECT 1 FROM reader_plans WHERE reader_id = ? AND status = 'active'
       )`,
    ).bind(id, plan.id, today, missingPlanAnchor, id, plan.id, revision, timeZone, writeToken, id));
  } else if (pointerRow.anchor_date === null) {
    statements.push(db.prepare(
      `UPDATE reader_plans SET anchor_date = ?, updated_at = CURRENT_TIMESTAMP
       WHERE reader_id = ? AND plan_id = ? AND ${activeGuard}`,
    ).bind(today, id, plan.id, id, plan.id, revision, timeZone, writeToken));
  }

  for (const track of plan.tracks) {
    const current = progressByTrack.get(track.id);
    const legacy = track.legacyListId === undefined ? undefined : legacyById.get(track.legacyListId);
    const anchoredCurrent = current?.anchor_date === null ? undefined : current;
    const anchoredLegacy = legacy?.anchor_date === null ? undefined : legacy;
    // A null non-Horner track is missing state, not a usable position with a
    // separately invented anchor. Rebuild catalog day one plus the plan's
    // effective elapsed clock so metadata, reading, and rewind stay coherent.
    // Legacy Horner rows with null anchors keep their chosen position and the
    // deployed Worker's historical "anchor it today" behavior.
    const unanchoredLegacy = plan.id === HORNER_PLAN.id ? legacy : undefined;
    const storedPosition = anchoredCurrent?.position
      ?? anchoredLegacy?.position
      ?? unanchoredLegacy?.position
      ?? 0;
    if (!validStoredPosition(track, storedPosition)) {
      throw new PlanStateError(
        "malformed_progress",
        "The active plan contains an invalid track position.",
        409,
        { planId: plan.id, trackId: track.id, position: storedPosition },
      );
    }
    const storedAnchor = anchoredCurrent?.anchor_date
      ?? anchoredLegacy?.anchor_date
      ?? (unanchoredLegacy ? today : addCalendarDays(today, -effectivePlanDay));
    const completedCount = anchoredCurrent?.completed_count
      ?? anchoredLegacy?.completed_count
      ?? unanchoredLegacy?.completed_count
      ?? 0;
    if (!validAnchorDate(storedAnchor, today) || !Number.isInteger(completedCount) || completedCount < 0) {
      throw new PlanStateError(
        "malformed_progress",
        "The active plan contains an invalid track anchor or completion count.",
        409,
        { planId: plan.id, trackId: track.id },
      );
    }
    // A missing plan anchor makes the plan day the only canonical clock. A
    // finite track restarts from catalog day one at that elapsed day; a repeat
    // track derives an origin that preserves its current selected chapter.
    // Both forms then share one anchor and rewind boundary with the plan row.
    const storedSelection = planAnchorMissing
      ? selectTrackEntry(track, storedPosition, calendarDaysBetween(storedAnchor, today))
      : null;
    const sourcePosition = planAnchorMissing
      ? track.kind === "finite"
        ? 0
        : originPosition(
          track,
          storedSelection?.status === "active" ? storedSelection.position : track.entries.length - 1,
          effectivePlanDay,
        )
      : storedPosition;
    const sourceAnchor = planAnchorMissing
      ? addCalendarDays(today, -effectivePlanDay)
      : storedAnchor;

    // Keep the rollback table complete for active Horner readers. Its trigger
    // may mirror the write, and the idempotent plan-table upsert below then
    // establishes the catalog-defined source of truth without a feedback loop.
    if (plan.id === HORNER_PLAN.id && track.legacyListId !== undefined && !legacy) {
      statements.push(db.prepare(
        `INSERT INTO progress (reader_id, list_id, position, anchor_date, completed_count)
         SELECT ?, ?, ?, ?, ? WHERE ${activeGuard}`,
      ).bind(
        id, track.legacyListId, sourcePosition, sourceAnchor, completedCount,
        id, plan.id, revision, timeZone, writeToken,
      ));
    } else if (
      plan.id === HORNER_PLAN.id
      && track.legacyListId !== undefined
      && (legacy?.anchor_date === null || planAnchorMissing)
    ) {
      statements.push(db.prepare(
        `UPDATE progress SET position = ?, anchor_date = ?, completed_count = ?,
           updated_at = CURRENT_TIMESTAMP
         WHERE reader_id = ? AND list_id = ? AND ${activeGuard}`,
      ).bind(
        sourcePosition, sourceAnchor, completedCount, id, track.legacyListId,
        id, plan.id, revision, timeZone, writeToken,
      ));
    }

    if (!current || current.anchor_date === null || planAnchorMissing) {
      statements.push(db.prepare(
        `INSERT INTO reader_plan_progress (
           reader_id, plan_id, track_id, position, anchor_date, completed_count, updated_at
         ) SELECT ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP WHERE ${activeGuard}
         ON CONFLICT (reader_id, plan_id, track_id) DO UPDATE SET
           position = excluded.position,
           anchor_date = excluded.anchor_date,
           completed_count = excluded.completed_count,
           updated_at = excluded.updated_at`,
      ).bind(
        id, plan.id, track.id, sourcePosition, sourceAnchor, completedCount,
        id, plan.id, revision, timeZone, writeToken,
      ));
    }
  }

  if (statements.length === 0) return false;
  statements.unshift(db.prepare(
    `UPDATE readers SET plan_write_token = ?
     WHERE id = ? AND active_plan_id = ? AND plan_revision = ? AND time_zone = ?
       AND plan_write_token IS NULL
       AND NOT EXISTS (SELECT 1 FROM delivery_claims dc WHERE dc.reader_id = readers.id
         AND dc.status IN ('reserved', 'attempted') AND dc.lease_expires_at > CURRENT_TIMESTAMP)`,
  ).bind(writeToken, id, plan.id, revision, timeZone));
  // CAS is deliberately last. If another request changed plan state after our
  // coherent read, every earlier statement's guard is false and this changes
  // zero rows, so the stale batch commits no partial writes.
  statements.push(db.prepare(
    `UPDATE readers SET plan_revision = plan_revision + 1, plan_write_token = NULL
     WHERE id = ? AND active_plan_id = ? AND plan_revision = ? AND time_zone = ?
       AND plan_write_token = ?
       AND EXISTS (
         SELECT 1 FROM reader_plans rp
         WHERE rp.reader_id = readers.id AND rp.plan_id = readers.active_plan_id
           AND rp.status = 'active'
       )`,
  ).bind(id, plan.id, revision, timeZone, writeToken));
  const results = await db.batch(statements);
  if (results.at(-1)?.meta.changes !== 1) {
    throw new PlanStateError("stale_plan_state", "The reading plan changed while its state was being repaired.");
  }
  return true;
}

async function readerState(db: D1Executor, id: string): Promise<ReaderState> {
  let raw = await loadRawReaderState(db, id);
  if (!raw.profile) {
    await ensureReader(db, id);
    raw = await loadRawReaderState(db, id);
  }
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (!raw.profile) throw new Error("Reader insert did not produce a profile row");
    const today = localDate(raw.profile.time_zone ?? DEFAULT_TIME_ZONE);
    try {
      if (await repairActivePlanState(db, id, today, raw)) raw = await loadRawReaderState(db, id);
      break;
    } catch (error) {
      if (!(error instanceof PlanStateError) || error.code !== "stale_plan_state" || attempt === 1) throw error;
      raw = await loadRawReaderState(db, id);
    }
  }
  if (!raw.profile) throw new Error("Reader profile disappeared during plan repair");
  const today = localDate(raw.profile.time_zone ?? DEFAULT_TIME_ZONE);
  validateCatalogPlanRows(raw.planRows, today);
  if (raw.profile.active_plan_id === null) return { profile: raw.profile, active: null, planRows: raw.planRows, today };
  const plan = planById(raw.profile.active_plan_id);
  const row = raw.planRows.find(({ plan_id, status }) => plan_id === raw.profile!.active_plan_id && status === "active");
  if (!plan || !row) {
    throw new PlanStateError("inconsistent_plan_state", "The active reading plan could not be loaded after repair.");
  }
  return {
    profile: raw.profile,
    active: { plan, row, progress: raw.progress, checks: raw.checks },
    planRows: raw.planRows,
    today,
  };
}

const elapsedTrackDays = (active: ActivePlanState, row: PlanProgressRow, today: string): number =>
  active.row.pacing === "manual" ? 0 : calendarDaysBetween(row.anchor_date ?? today, today);

const selectionProgress = (active: ActivePlanState, today: string) => active.progress.map((row) => ({
  trackId: row.track_id,
  position: row.position,
  anchorDate: active.row.pacing === "manual" ? today : row.anchor_date ?? today,
}));

const selectionsFromProgress = (
  active: ActivePlanState,
  today: string,
): Omit<Reading, "verses" | "audio">[] => {
  const selection = selectPlanDay(active.plan, selectionProgress(active, today), today);
  return selection.entries.flatMap(({ entry, position, trackIndex }) => {
    const track = active.plan.tracks[trackIndex];
    const listId = track.legacyListId ?? trackIndex + 1;
    return entry.chapters.map((chapter) => ({
      listId,
      listName: track.name,
      listLength: track.entries.length,
      planId: active.plan.id,
      trackId: track.id,
      trackName: track.name,
      position,
      reference: passageReference(chapter),
      ...(chapter.sources && { sources: chapter.sources }),
      ...(passageEdition(chapter.sources) && { editionName: passageEdition(chapter.sources) }),
      bookCode: chapter.bookCode,
      chapter: chapter.chapter,
    }));
  });
};

type ChecklistReadingKey = {
  trackId: string;
  position: number;
  bookCode: string;
  chapter: number;
};

const checklistReadingKey = (
  reading: Pick<Reading, "trackId" | "position" | "bookCode" | "chapter">,
): ChecklistReadingKey => ({
  trackId: reading.trackId,
  position: reading.position,
  bookCode: reading.bookCode,
  chapter: reading.chapter,
});

const sameChecklistReading = (check: PlanCheckRow, reading: ChecklistReadingKey): boolean =>
  check.track_id === reading.trackId
  && check.position === reading.position
  && check.book_code === reading.bookCode
  && check.chapter === reading.chapter;

const checklistStatePayload = (
  active: ActivePlanState,
  today: string,
  selections = selectionsFromProgress(active, today),
): Record<string, unknown> => {
  const manual = active.row.pacing === "manual";
  const checked = manual
    ? selections.filter((reading) => active.checks.some((check) =>
      sameChecklistReading(check, checklistReadingKey(reading))))
      .map(checklistReadingKey)
    : [];
  return {
    pacing: active.row.pacing,
    set: planDayPosition(active, today) + 1,
    checked,
    canAdvance: manual && selections.length > 0 && checked.length === selections.length,
  };
};

const planDayPosition = (active: ActivePlanState, today: string): number =>
  active.row.pacing === "manual"
    ? active.row.day_position
    : active.row.day_position + calendarDaysBetween(active.row.anchor_date ?? today, today);

const originPosition = (track: PlanTrack, materializedPosition: number, elapsedDays: number): number =>
  track.kind === "repeat"
    ? ((materializedPosition - elapsedDays) % track.entries.length + track.entries.length) % track.entries.length
    : materializedPosition - elapsedDays;

// Switching away and restarting a different finished plan share one rule for
// freezing the outgoing clock. A finite plan that has elapsed past its final
// reading is finished and bounded at its last day; every other plan is paused
// exactly where it is. Keeping this materialization in one place prevents the
// two replacement mutations from disagreeing about dormant state.
const outgoingPlanState = (active: ActivePlanState, today: string) => {
  const selection = selectPlanDay(active.plan, selectionProgress(active, today), today);
  const progressByTrack = new Map(active.progress.map((row) => [row.track_id, row]));
  const tracks = active.plan.tracks.map((track) => {
    const row = progressByTrack.get(track.id)!;
    const selected = selectTrackEntry(track, row.position, elapsedTrackDays(active, row, today));
    return {
      track,
      position: selected.status === "active" ? selected.position : track.entries.length - 1,
      completedCount: row.completed_count,
    };
  });
  const complete = selection.status === "complete";
  return {
    tracks,
    status: complete ? "finished" as const : "paused" as const,
    dayPosition: active.plan.kind === "finite" && complete
      ? active.plan.totalDays - 1
      : planDayPosition(active, today),
    completedOn: complete ? today : null,
  };
};

const activePlanPayload = (active: ActivePlanState, today: string): Record<string, unknown> => {
  const selection = selectPlanDay(active.plan, selectionProgress(active, today), today);
  const dayPosition = planDayPosition(active, today);
  return {
    id: active.plan.id,
    name: active.plan.name,
    shortName: active.plan.shortName,
    kind: active.plan.kind,
    dailyLoad: active.plan.dailyLoad,
    duration: active.plan.duration,
    shape: active.plan.shape,
    blurb: active.plan.blurb,
    method: active.plan.method,
    attribution: active.plan.attribution,
    source: active.plan.source ?? null,
    pacing: active.row.pacing,
    status: selection.status,
    startedOn: active.row.started_on,
    dayPosition,
    day: dayPosition + 1,
    totalDays: active.plan.kind === "finite" ? active.plan.totalDays : null,
    controls: {
      ...active.plan.controls,
      shiftDays: active.row.pacing === "calendar" && active.plan.controls.shiftDays,
      startingPositions: active.row.pacing === "calendar" && active.plan.controls.startingPositions,
      checklist: active.plan.controls.checklist === true,
    },
    isFinalDay: active.plan.kind === "finite"
      && selection.status === "active"
      && dayPosition === active.plan.totalDays - 1,
    tracks: active.plan.tracks.map((track) => ({
      id: track.id,
      name: track.name,
      summary: track.summary,
      kind: track.kind,
      length: track.entries.length,
    })),
  };
};

const planStats = (plan: ReadingPlan): { days: number; chapters: number; uniqueBooks: number } => {
  const chapters = plan.tracks.flatMap((track) => track.entries.flatMap((entry) => entry.chapters));
  return {
    days: plan.kind === "finite" ? plan.totalDays : 0,
    chapters: chapters.length,
    uniqueBooks: new Set(chapters.map(({ bookCode }) => bookCode)).size,
  };
};

const catalogPayloads = (planRows: readonly ReaderPlanRow[], active: ActivePlanState | null, today: string) =>
  PLAN_CATALOG.map((plan) => {
    const row = planRows.find(({ plan_id }) => plan_id === plan.id);
    const state = row?.status ?? "new";
    const day = !row ? null : row.status === "active"
      ? planDayPosition(active!, today) + 1
      : row.day_position + 1;
    return {
      id: plan.id, name: plan.name, shortName: plan.shortName, kind: plan.kind,
      dailyLoad: plan.dailyLoad, duration: plan.duration, shape: plan.shape,
      blurb: plan.blurb, method: plan.method, attribution: plan.attribution,
      source: plan.source ?? null, totalDays: plan.kind === "finite" ? plan.totalDays : null,
      controls: plan.controls,
      tracks: plan.tracks.map((track) => ({ id: track.id, name: track.name,
        summary: track.summary, kind: track.kind, length: track.entries.length })),
      state, day, completedOn: row?.completed_on ?? null,
    };
  });

const stateHistoryPayload = (planRows: readonly ReaderPlanRow[], active: ActivePlanState | null, today: string) => {
  const planStates = catalogPayloads(planRows, active, today);
  const history = planStates.filter(({ state }) => state === "paused" || state === "finished")
    .sort((a, b) => (b.completedOn ?? "").localeCompare(a.completedOn ?? "") || a.name.localeCompare(b.name));
  const latest = history.find((item) => item.state === "finished" && planById(item.id)?.kind === "finite");
  const finale = latest && latest.completedOn
    ? { ...latest, completedOn: latest.completedOn, stats: planStats(planById(latest.id)!) }
    : null;
  return { planStates, history, finale };
};

async function finishExhaustedPlan(db: D1Executor, state: ReaderState, today: string): Promise<void> {
  if (!state.active) return;
  const { profile, active } = state;
  if (active.plan.kind !== "finite") return;
  const token = crypto.randomUUID();
  const guard = `EXISTS (SELECT 1 FROM readers r WHERE r.id = ? AND r.active_plan_id = ?
    AND r.plan_revision = ? AND r.time_zone = ? AND r.plan_write_token = ?)`;
  const statements: D1PreparedStatement[] = [db.prepare(
    `UPDATE readers SET plan_write_token = ? WHERE id = ? AND active_plan_id = ?
       AND plan_revision = ? AND time_zone = ? AND plan_write_token IS NULL
       AND NOT EXISTS (SELECT 1 FROM delivery_claims dc WHERE dc.reader_id = readers.id
         AND dc.status IN ('reserved', 'attempted') AND dc.lease_expires_at > CURRENT_TIMESTAMP)`,
  ).bind(token, profile.id, active.plan.id, profile.plan_revision, profile.time_zone),
    db.prepare(
      `UPDATE reader_plans SET status = 'finished', day_position = ?, anchor_date = ?,
         completed_on = ?, updated_at = CURRENT_TIMESTAMP
       WHERE reader_id = ? AND plan_id = ? AND status = 'active'
         AND ${guard}`,
    ).bind(active.plan.totalDays - 1, today, today, profile.id, active.plan.id,
      profile.id, active.plan.id, profile.plan_revision, profile.time_zone, token),
  ];
  statements.push(...active.plan.tracks.map((track) => db.prepare(
    `UPDATE reader_plan_progress SET position = ?, anchor_date = ?, completed_count = ?,
       updated_at = CURRENT_TIMESTAMP WHERE reader_id = ? AND plan_id = ? AND track_id = ? AND ${guard}`,
  ).bind(track.entries.length - 1, today, track.entries.length, profile.id, active.plan.id, track.id,
    profile.id, active.plan.id, profile.plan_revision, profile.time_zone, token)));
  statements.push(db.prepare(
      `UPDATE readers SET active_plan_id = NULL, plan_revision = plan_revision + 1, plan_write_token = NULL
       WHERE id = ? AND active_plan_id = ? AND plan_revision = ? AND time_zone = ? AND plan_write_token = ?
         AND EXISTS (
           SELECT 1 FROM reader_plans rp WHERE rp.reader_id = readers.id
             AND rp.plan_id = ? AND rp.status = 'finished' AND rp.completed_on = ?
         )`,
    ).bind(profile.id, active.plan.id, profile.plan_revision, profile.time_zone, token, active.plan.id, today));
  const results = await db.batch(statements);
  if (results.at(-1)?.meta.changes !== 1) {
    throw new Error(`Could not atomically finish plan ${active.plan.id} for reader ${profile.id}`);
  }
}

type DeliveryContext = {
  planId: string;
  planRevision: number;
  planName: string;
  planDay: number;
  totalDays: number | null;
  selections: Omit<Reading, "verses" | "audio">[];
};

async function deliveryContext(db: D1Executor, id: string, today: string): Promise<DeliveryContext | null> {
  const state = await readerState(db, id);
  if (!state.active) return null;
  const selection = selectPlanDay(state.active.plan, selectionProgress(state.active, today), today);
  if (selection.status === "complete") {
    await finishExhaustedPlan(db, state, today);
    return null;
  }
  return {
    planId: state.active.plan.id,
    planRevision: state.profile.plan_revision,
    planName: state.active.plan.name,
    planDay: planDayPosition(state.active, today) + 1,
    totalDays: state.active.plan.kind === "finite" ? state.active.plan.totalDays : null,
    selections: selectionsFromProgress(state.active, today),
  };
}

async function attachVerses(
  db: D1Executor,
  selections: Omit<Reading, "verses" | "audio">[],
  translation: TranslationPreference,
): Promise<Reading[]> {
  const slices = selections.flatMap(reading => passageSources(reading));
  const results = await db.batch<VerseRow>(slices.map(source => db.prepare(
    "SELECT verse, text FROM verses WHERE translation = ? AND book_code = ? AND chapter = ? AND verse >= ? AND verse <= ? ORDER BY verse",
  ).bind(source.edition ?? translation, source.bookCode, source.chapter, source.fromVerse ?? 1, source.toVerse ?? 1000)));
  let offset = 0;
  return selections.map(reading => {
    const sources = passageSources(reading);
    const verses = sources.flatMap(source => {
      const rows = results[offset++].results;
      if (!rows.length) throw new Error(`Missing ${source.edition ?? translation} text for ${reading.reference}`);
      return rows;
    });
    const source = sources[0];
    const whole = sources.length === 1 && source.fromVerse === undefined && source.toVerse === undefined && !source.edition;
    return { ...reading, verses, audio: whole ? audioForTranslation(translation, source.bookCode, source.chapter) : null };
  });
}

async function deliveryReadingsForReader(
  db: D1Executor,
  id: string,
  today: string,
  translation: TranslationPreference,
): Promise<(DeliveryContext & { readings: Reading[] }) | null> {
  const context = await deliveryContext(db, id, today);
  if (!context) return null;
  return { ...context, readings: await attachVerses(db, context.selections, translation) };
}

async function readerRow(db: D1Executor, id: string): Promise<ReaderProfile | null> {
  return db.prepare(READER_SQL).bind(id).first<ReaderProfile>();
}

async function bootstrapReaderState(
  db: D1Executor,
  reader: { id: string; isNew: boolean },
): Promise<ReaderState> {
  if (!reader.isNew) return readerState(db, reader.id);

  // With no valid reader cookie the database is known not to contain this
  // freshly generated UUID. Create the complete default state in one batch,
  // then use the same known defaults in memory instead of probing and reading
  // them back. Existing-cookie readers retain the full repair path above.
  const [readerInsert] = await ensureReader(db, reader.id);
  // UUID collisions are fantastically unlikely, but INSERT OR IGNORE gives us
  // a cheap, authoritative signal. If the supposedly fresh id already existed,
  // never replace its real preferences with defaults in the response.
  if (readerInsert.meta.changes !== 1) return readerState(db, reader.id);
  // The migration trigger created the plan row. Catalog repair now creates the
  // exact active tracks (and Horner rollback rows) before any payload is built.
  return readerState(db, reader.id);
}

async function getReadings(request: Request, env: RequestEnv): Promise<Response> {
  const reader = readerId(request);
  let state: ReaderState;
  try {
    state = await readerState(env.DB, reader.id);
  } catch (error) {
    return planErrorResponse(error);
  }
  const { profile, active, today } = state;
  // Preparing the next day removes the network from tomorrow's Home Screen
  // launch. Keep the window deliberately narrow so this cannot become an
  // arbitrary historical-reading endpoint or create unbounded device caches.
  const askedDate = new URL(request.url).searchParams.get("date");
  const date = active?.row.pacing === "manual"
    ? today
    : askedDate && [today, addCalendarDays(today, 1)].includes(askedDate)
    ? askedDate
    : today;
  // The walkthrough shows a translation the moment it is tapped, so the reading
  // can be asked for by name rather than waiting for the choice to finish
  // saving. Only a name we ship counts; anything else falls back to the row.
  const asked = new URL(request.url).searchParams.get("translation");
  const translation = (TRANSLATION_IDS as string[]).includes(asked ?? "")
    ? asked as TranslationPreference
    : profile?.translation_preference ?? DEFAULT_TRANSLATION;
  // Repairs anchor the reader on the actual current day, never the future day
  // merely being prefetched.
  const selections = active ? selectionsFromProgress(active, date) : [];
  const readings = await attachVerses(env.DB, selections, translation);
  const statePayload = stateHistoryPayload(state.planRows, active, today);
  const delivery = deliveryStatePayload(profile);
  return json({
    date,
    dateLabel: dateLabel(date),
    rewindAvailable: active?.row.pacing === "calendar" ? rewindAvailable(active.progress, date) : 0,
    translation: TRANSLATIONS[translation],
    readings,
    plan: active ? activePlanPayload(active, date) : null,
    checklist: active ? checklistStatePayload(active, date, selections) : null,
    planRevision: profile.plan_revision,
    ...statePayload,
    delivery,
  }, {
    headers: { "set-cookie": cookieHeader(reader.id, request) },
  });
}

const normalizeEmail = (value: unknown): string | null => {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 254 ? email : null;
};

const normalizeKindleEmail = (value: unknown): string | null => {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  return /^[^\s@]+@kindle\.com$/.test(email) && email.length <= 254 ? email : null;
};

const normalizeKindleEmails = (value: unknown): string[] | null => {
  if (!Array.isArray(value) || value.length > MAX_KINDLE_ADDRESSES) return null;
  const emails: string[] = [];
  for (const candidate of value) {
    const email = normalizeKindleEmail(candidate);
    if (!email) return null;
    if (!emails.includes(email)) emails.push(email);
  }
  return emails;
};

const kindleSender = (env: RequestEnv): string | null => env.KINDLE_EMAIL_FROM ?? env.EMAIL_FROM ?? null;

// Reader-facing mail is from the app, not from an address. Kindle mail keeps
// the bare address: its recipient is Amazon's ingestion service, which matches
// the approved sender on the address alone and shows a reader nothing.
const readerSender = (from: string): { email: string; name: string } => ({ email: from, name: "Read the Bible" });

function deliveryStatePayload(profile: ReaderProfile): Record<string, unknown> {
  return {
    email: profile.emails_enabled === 1 && profile.email !== null,
    kindle: profile.kindle_enabled === 1 && profile.kindle_sender_confirmed === 1 && (profile.kindle_address_count ?? 0) > 0,
    push: (profile.push_subscription_count ?? 0) > 0,
    hour: profile.delivery_hour,
    timeZone: profile.time_zone,
  };
}

function profilePayload(
  env: RequestEnv,
  profile: ReaderProfile,
  kindleAddresses: string[],
  active: ActivePlanState | null,
  today: string,
  planRows: readonly ReaderPlanRow[] = [],
): Record<string, unknown> {
  const progressByTrack = new Map(active?.progress.map((row) => [row.track_id, row]) ?? []);
  const statePayload = stateHistoryPayload(planRows, active, today);
  return {
    email: profile.email,
    emailsEnabled: profile.emails_enabled === 1,
    emailContentPreference: profile.email_content_preference,
    fontPreference: profile.font_preference,
    translationPreference: profile.translation_preference,
    kindleAddresses,
    kindleEnabled: profile.kindle_enabled === 1,
    kindleSenderConfirmed: profile.kindle_sender_confirmed === 1,
    kindleSender: kindleSender(env),
    timeZone: profile.time_zone,
    deliveryHour: profile.delivery_hour,
    translations: TRANSLATION_IDS.map((translation) => TRANSLATIONS[translation]),
    date: today,
    plan: active ? activePlanPayload(active, today) : null,
    planRevision: profile.plan_revision,
    planStates: PLAN_CATALOG.map((plan) => {
      const row = planRows.find(({ plan_id }) => plan_id === plan.id);
      const status = row?.status ?? "new";
      const day = !row ? null : row.status === "active"
        ? planDayPosition(active!, today) + 1
        : row.day_position + 1;
      return {
        id: plan.id,
        name: plan.name,
        shortName: plan.shortName,
        kind: plan.kind,
        dailyLoad: plan.dailyLoad,
        duration: plan.duration,
        shape: plan.shape,
        blurb: plan.blurb,
        method: plan.method,
        attribution: plan.attribution,
        source: plan.source ?? null,
        totalDays: plan.kind === "finite" ? plan.totalDays : null,
        controls: plan.controls,
        tracks: plan.tracks.map((track) => ({
          id: track.id, name: track.name, summary: track.summary,
          kind: track.kind, length: track.entries.length,
        })),
        state: status,
        day,
        completedOn: row?.completed_on ?? null,
      };
    }),
    history: statePayload.history,
    finale: statePayload.finale,
    rewindAvailable: active?.row.pacing === "calendar" ? rewindAvailable(active.progress, today) : 0,
    lists: active?.plan.tracks.map((track) => {
      const progress = progressByTrack.get(track.id)!;
      const selection = selectTrackEntry(
        track,
        progress.position,
        elapsedTrackDays(active, progress, today),
      );
      return {
        id: track.legacyListId ?? track.id,
        trackId: track.id,
        name: track.name,
        position: selection.status === "active" ? selection.position : track.entries.length - 1,
        options: active.row.pacing === "calendar" && active.plan.controls.startingPositions
          ? track.entries.map((entry, position) => ({
            position,
            reference: entry.label ?? entry.chapters
              .map((chapter) => `${chapter.bookName} ${chapter.chapter}`)
              .join(", "),
          }))
          : [],
      };
    }) ?? [],
    onboarding: profile.onboarding,
  };
}

const bootstrapProfile = (profile: ReaderProfile, isNewReader: boolean): Record<string, unknown> => ({
  email: profile.email,
  fontPreference: profile.font_preference,
  translationPreference: profile.translation_preference,
  timeZone: profile.time_zone,
  deliveryHour: profile.delivery_hour,
  onboarding: profile.onboarding,
  isNewReader,
});

async function getProfile(request: Request, env: RequestEnv): Promise<Response> {
  const reader = readerId(request);
  let state: ReaderState;
  try {
    state = await readerState(env.DB, reader.id);
  } catch (error) {
    return planErrorResponse(error);
  }
  const addresses = await env.DB.prepare(
    "SELECT email FROM kindle_addresses WHERE reader_id = ? ORDER BY sort_order, created_at, email",
  ).bind(reader.id).all<{ email: string }>();
  return json({
    ...profilePayload(env, state.profile, addresses.results.map(({ email }) => email), state.active, state.today, state.planRows),
    analytics: await analyticsConfig(env, reader.id),
  }, {
    headers: { "set-cookie": cookieHeader(reader.id, request) },
  });
}

async function getBootstrap(request: Request, env: RequestEnv): Promise<Response> {
  const reader = readerId(request);
  let state: ReaderState;
  try {
    state = await bootstrapReaderState(env.DB, reader);
  } catch (error) {
    return planErrorResponse(error);
  }
  const { profile, active, today } = state;
  const selections = active ? selectionsFromProgress(active, today) : [];
  const translation = profile.translation_preference;
  const readings = await attachVerses(env.DB, selections, translation);
  const statePayload = stateHistoryPayload(state.planRows, active, today);
  const delivery = deliveryStatePayload(profile);
  return json({
    date: today,
    dateLabel: dateLabel(today),
    rewindAvailable: active?.row.pacing === "calendar" ? rewindAvailable(active.progress, today) : 0,
    translation: TRANSLATIONS[translation],
    readings,
    plan: active ? activePlanPayload(active, today) : null,
    checklist: active ? checklistStatePayload(active, today, selections) : null,
    planRevision: profile.plan_revision,
    ...statePayload,
    delivery,
    profile: bootstrapProfile(profile, reader.isNew),
    analytics: await analyticsConfig(env, reader.id),
  }, { headers: { "set-cookie": cookieHeader(reader.id, request) } });
}

// A timezone change can move the reader's local date across a calendar
// boundary even though no reading day elapsed. Shift every stored clock by
// the same signed amount so active and paused plans keep their selections and
// no legitimate anchor becomes future-dated in the new zone.
async function rebaseReaderTimeZone(
  db: D1Executor,
  id: string,
  timeZone: string,
): Promise<void> {
  const state = await readerState(db, id);
  const previousTimeZone = state.profile.time_zone;
  if (timeZone === previousTimeZone) return;

  const previousToday = localDate(previousTimeZone);
  const nextToday = localDate(timeZone);
  const modifier = `${signedCalendarDaysBetween(previousToday, nextToday)} days`;
  const revision = state.profile.plan_revision;
  const activePlanId = state.profile.active_plan_id;
  const writeToken = crypto.randomUUID();
  const tokenGuard = `EXISTS (
    SELECT 1 FROM readers r
    WHERE r.id = ? AND r.active_plan_id IS ? AND r.plan_revision = ?
      AND r.time_zone = ? AND r.plan_write_token = ?
  )`;
  const statements = [
    db.prepare(
      `UPDATE readers SET plan_write_token = ?
       WHERE id = ? AND active_plan_id IS ? AND plan_revision = ? AND time_zone = ?
         AND plan_write_token IS NULL
         AND NOT EXISTS (SELECT 1 FROM delivery_claims dc WHERE dc.reader_id = readers.id
           AND dc.status IN ('reserved', 'attempted') AND dc.lease_expires_at > CURRENT_TIMESTAMP)`,
    ).bind(writeToken, id, activePlanId, revision, previousTimeZone),
    db.prepare(
      `UPDATE reader_plan_progress
       SET anchor_date = date(anchor_date, ?), updated_at = CURRENT_TIMESTAMP
       WHERE reader_id = ? AND anchor_date IS NOT NULL AND ${tokenGuard}`,
    ).bind(
      modifier, id,
      id, activePlanId, revision, previousTimeZone, writeToken,
    ),
    db.prepare(
      `UPDATE reader_plans
       SET anchor_date = date(anchor_date, ?), updated_at = CURRENT_TIMESTAMP
       WHERE reader_id = ? AND anchor_date IS NOT NULL AND ${tokenGuard}`,
    ).bind(
      modifier, id,
      id, activePlanId, revision, previousTimeZone, writeToken,
    ),
    // Keep the rollback table on the same local-calendar clock. For active
    // Horner, the 0014 bridge mirrors these values while plan_write_token
    // suppresses an extra revision bump.
    db.prepare(
      `UPDATE progress
       SET anchor_date = date(anchor_date, ?), updated_at = CURRENT_TIMESTAMP
       WHERE reader_id = ? AND anchor_date IS NOT NULL AND ${tokenGuard}`,
    ).bind(
      modifier, id,
      id, activePlanId, revision, previousTimeZone, writeToken,
    ),
    db.prepare(
      `UPDATE readers
       SET time_zone = ?, plan_revision = plan_revision + 1, plan_write_token = NULL
       WHERE id = ? AND active_plan_id IS ? AND plan_revision = ? AND time_zone = ?
         AND plan_write_token = ?`,
    ).bind(timeZone, id, activePlanId, revision, previousTimeZone, writeToken),
  ];
  const results = await db.batch(statements);
  if (results.at(-1)?.meta.changes !== 1) {
    throw new PlanStateError(
      "stale_plan_state",
      "The reading plan changed while its time zone was being updated.",
    );
  }
}

async function saveProfile(request: Request, env: RequestEnv): Promise<Response> {
  let payload: { email?: unknown; timeZone?: unknown };
  try {
    payload = await request.json<{ email?: unknown; timeZone?: unknown }>();
  } catch {
    return json({ error: "Enter a valid email address." }, { status: 400 });
  }
  const email = normalizeEmail(payload.email);
  if (!email) return json({ error: "Enter a valid email address." }, { status: 400 });

  const current = readerId(request);
  await ensureReader(env.DB, current.id);
  const existing = await env.DB.prepare("SELECT id FROM readers WHERE email = ?").bind(email).first<{ id: string }>();
  const targetId = existing?.id ?? current.id;
  if (!existing) {
    // The browser knows the reader's zone; adopting it here means the preferred
    // delivery time they pick later already means what they expect. Adding an
    // email saves the profile, but does not turn on delivery.
    const timeZone = normalizeTimeZone(payload.timeZone) ?? DEFAULT_TIME_ZONE;
    try {
      await rebaseReaderTimeZone(env.DB, current.id, timeZone);
    } catch (error) {
      return planErrorResponse(error);
    }
    await env.DB.prepare(
      "UPDATE readers SET email = ?, emails_enabled = 0 WHERE id = ?",
    ).bind(email, current.id).run();
  }

  return json({ ok: true, existing: Boolean(existing) }, {
    headers: { "set-cookie": cookieHeader(targetId, request) },
  });
}

const currentReadingsPayload = async (
  db: D1Executor,
  state: ReaderState,
): Promise<Record<string, unknown>> => {
  const { active, profile, today } = state;
  const selections = active ? selectionsFromProgress(active, today) : [];
  const translation = profile.translation_preference;
  return {
    date: today,
    dateLabel: dateLabel(today),
    rewindAvailable: active?.row.pacing === "calendar" ? rewindAvailable(active.progress, today) : 0,
    translation: TRANSLATIONS[translation],
    readings: await attachVerses(db, selections, translation),
    plan: active ? activePlanPayload(active, today) : null,
    checklist: active ? checklistStatePayload(active, today, selections) : null,
    planRevision: profile.plan_revision,
  };
};

async function saveChecklistPacing(request: Request, env: RequestEnv): Promise<Response> {
  let payload: { planId?: unknown; revision?: unknown; pacing?: unknown };
  try { payload = await request.json(); } catch {
    return planError("invalid_checklist", "The checklist choice could not be read.", 400);
  }
  const revision = Number(payload.revision);
  if (typeof payload.planId !== "string" || !Number.isInteger(revision) || revision < 0
    || (payload.pacing !== "calendar" && payload.pacing !== "manual")) {
    return planError("invalid_checklist", "Provide the active plan, revision, and reading pace.", 400);
  }
  const reader = readerId(request);
  let state: ReaderState;
  try { state = await readerState(env.DB, reader.id); } catch (error) { return planErrorResponse(error); }
  const { active, profile, today } = state;
  if (!active || active.plan.id !== payload.planId || profile.plan_revision !== revision) {
    return planError("stale_plan_state", "The reading plan changed before the checklist was saved.", 409, {
      planId: profile.active_plan_id,
      revision: profile.plan_revision,
    });
  }
  if (active.plan.controls.checklist !== true) {
    return planError(
      "plan_control_unavailable",
      "Checklist pacing is unavailable for this plan.",
      400,
      { planId: active.plan.id, control: "checklist" },
    );
  }
  if (active.row.pacing === payload.pacing) {
    return json({ ok: true, idempotent: true, ...await currentReadingsPayload(env.DB, state) }, {
      headers: { "set-cookie": cookieHeader(reader.id, request) },
    });
  }

  const materialized = outgoingPlanState(active, today);
  if (materialized.status === "finished") {
    return planError("plan_complete", "This reading plan has no active set to track.", 409);
  }
  const nextPacing = payload.pacing;
  const dayPosition = materialized.dayPosition;
  const token = crypto.randomUUID();
  const guard = `EXISTS (
    SELECT 1 FROM readers r JOIN reader_plans rp
      ON rp.reader_id = r.id AND rp.plan_id = r.active_plan_id
    WHERE r.id = ? AND r.active_plan_id = ? AND r.plan_revision = ?
      AND r.time_zone = ? AND r.plan_write_token = ? AND rp.status = 'active'
      AND rp.pacing = ?
  )`;
  const guardArgs = [reader.id, active.plan.id, revision, profile.time_zone, token, active.row.pacing];
  const statements: D1PreparedStatement[] = [env.DB.prepare(
    `UPDATE readers SET plan_write_token = ?
     WHERE id = ? AND active_plan_id = ? AND plan_revision = ? AND time_zone = ?
       AND plan_write_token IS NULL
       AND EXISTS (SELECT 1 FROM reader_plans rp WHERE rp.reader_id = readers.id
         AND rp.plan_id = readers.active_plan_id AND rp.status = 'active' AND rp.pacing = ?)
       AND NOT EXISTS (SELECT 1 FROM delivery_claims dc WHERE dc.reader_id = readers.id
         AND dc.status IN ('reserved', 'attempted') AND dc.lease_expires_at > CURRENT_TIMESTAMP)`,
  ).bind(token, reader.id, active.plan.id, revision, profile.time_zone, active.row.pacing)];
  for (const item of materialized.tracks) {
    statements.push(env.DB.prepare(
      `UPDATE reader_plan_progress SET position = ?, anchor_date = ?, updated_at = CURRENT_TIMESTAMP
       WHERE reader_id = ? AND plan_id = ? AND track_id = ? AND ${guard}`,
    ).bind(item.position, today, reader.id, active.plan.id, item.track.id, ...guardArgs));
    if (active.plan.id === HORNER_PLAN.id) {
      statements.push(env.DB.prepare(
        `UPDATE progress SET position = ?, anchor_date = ?, updated_at = CURRENT_TIMESTAMP
         WHERE reader_id = ? AND list_id = ? AND ${guard}`,
      ).bind(item.position, today, reader.id, legacyListId(item.track), ...guardArgs));
    }
  }
  // Clear abandoned sets while the guard still describes the old pacing.
  // Changing the parent row first would make this guarded cleanup a no-op in
  // the same batch.
  statements.push(env.DB.prepare(
    `DELETE FROM reader_plan_checks
     WHERE reader_id = ? AND plan_id = ? AND set_position <> ? AND ${guard}`,
  ).bind(reader.id, active.plan.id, dayPosition, ...guardArgs));
  statements.push(env.DB.prepare(
    `UPDATE reader_plans SET pacing = ?, day_position = ?, anchor_date = ?, updated_at = CURRENT_TIMESTAMP
     WHERE reader_id = ? AND plan_id = ? AND status = 'active' AND ${guard}`,
  ).bind(nextPacing, dayPosition, today, reader.id, active.plan.id, ...guardArgs));
  statements.push(env.DB.prepare(
    `UPDATE readers SET plan_revision = plan_revision + 1, plan_write_token = NULL
     WHERE id = ? AND active_plan_id = ? AND plan_revision = ? AND time_zone = ?
       AND plan_write_token = ?
       AND EXISTS (SELECT 1 FROM reader_plans rp WHERE rp.reader_id = readers.id
         AND rp.plan_id = readers.active_plan_id AND rp.status = 'active'
         AND rp.pacing = ? AND rp.day_position = ?)`,
  ).bind(reader.id, active.plan.id, revision, profile.time_zone, token, nextPacing, dayPosition));
  const results = await env.DB.batch(statements);
  if (results.at(-1)?.meta.changes !== 1) {
    return planError("stale_plan_state", "The reading plan changed before the checklist was saved.", 409);
  }
  const updated = await readerState(env.DB, reader.id);
  return json({ ok: true, ...await currentReadingsPayload(env.DB, updated) }, {
    headers: { "set-cookie": cookieHeader(reader.id, request) },
  });
}

async function saveChecklistCheck(request: Request, env: RequestEnv): Promise<Response> {
  let payload: {
    planId?: unknown; set?: unknown; trackId?: unknown; position?: unknown;
    bookCode?: unknown; chapter?: unknown; checked?: unknown;
  };
  try { payload = await request.json(); } catch {
    return planError("invalid_check", "The checklist update could not be read.", 400);
  }
  const setPosition = Number(payload.set) - 1;
  const position = Number(payload.position);
  const chapter = Number(payload.chapter);
  if (typeof payload.planId !== "string" || typeof payload.trackId !== "string"
    || typeof payload.bookCode !== "string" || typeof payload.checked !== "boolean"
    || !Number.isInteger(setPosition) || setPosition < 0
    || !Number.isInteger(position) || position < 0
    || !Number.isInteger(chapter) || chapter < 1) {
    return planError("invalid_check", "Choose a chapter from the current checklist.", 400);
  }
  const reader = readerId(request);
  let state: ReaderState;
  try { state = await readerState(env.DB, reader.id); } catch (error) { return planErrorResponse(error); }
  const { active } = state;
  if (!active || active.plan.id !== payload.planId || active.row.pacing !== "manual"
    || active.row.day_position !== setPosition) {
    return planError("stale_checklist", "The checklist changed before that chapter was saved.", 409);
  }
  const key: ChecklistReadingKey = {
    trackId: payload.trackId,
    position,
    bookCode: payload.bookCode,
    chapter,
  };
  const current = selectionsFromProgress(active, state.today).map(checklistReadingKey);
  if (!current.some((reading) =>
    reading.trackId === key.trackId && reading.position === key.position
    && reading.bookCode === key.bookCode && reading.chapter === key.chapter)) {
    return planError("stale_checklist", "That chapter is not in the current checklist.", 409);
  }
  const liveGuard = `EXISTS (
    SELECT 1 FROM readers r JOIN reader_plans rp
      ON rp.reader_id = r.id AND rp.plan_id = r.active_plan_id
    JOIN reader_plan_progress rpp
      ON rpp.reader_id = r.id AND rpp.plan_id = rp.plan_id AND rpp.track_id = ?
    WHERE r.id = ? AND r.active_plan_id = ? AND r.plan_write_token IS NULL
      AND rp.status = 'active' AND rp.pacing = 'manual' AND rp.day_position = ?
      AND rpp.position = ?
  )`;
  if (payload.checked) {
    await env.DB.prepare(
      `INSERT INTO reader_plan_checks
         (reader_id, plan_id, set_position, track_id, position, book_code, chapter, checked_at)
       SELECT ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP WHERE ${liveGuard}
       ON CONFLICT (reader_id, plan_id, set_position, track_id, position, book_code, chapter)
       DO UPDATE SET checked_at = excluded.checked_at`,
    ).bind(
      reader.id, active.plan.id, setPosition, key.trackId, key.position, key.bookCode, key.chapter,
      key.trackId, reader.id, active.plan.id, setPosition, key.position,
    ).run();
  } else {
    await env.DB.prepare(
      `DELETE FROM reader_plan_checks
       WHERE reader_id = ? AND plan_id = ? AND set_position = ? AND track_id = ?
         AND position = ? AND book_code = ? AND chapter = ? AND ${liveGuard}`,
    ).bind(
      reader.id, active.plan.id, setPosition, key.trackId, key.position, key.bookCode, key.chapter,
      key.trackId, reader.id, active.plan.id, setPosition, key.position,
    ).run();
  }
  const updated = await readerState(env.DB, reader.id);
  if (!updated.active || updated.active.plan.id !== active.plan.id
    || updated.active.row.pacing !== "manual" || updated.active.row.day_position !== setPosition) {
    return planError("stale_checklist", "The checklist changed before that chapter was saved.", 409);
  }
  const persisted = updated.active.checks.some((check) => sameChecklistReading(check, key));
  if (persisted !== payload.checked) {
    return planError("stale_checklist", "The checklist changed before that chapter was saved.", 409);
  }
  return json({
    ok: true,
    checklist: checklistStatePayload(updated.active, updated.today),
    planRevision: updated.profile.plan_revision,
  }, { headers: { "set-cookie": cookieHeader(reader.id, request) } });
}

async function advanceChecklist(request: Request, env: RequestEnv): Promise<Response> {
  let payload: { planId?: unknown; revision?: unknown; requestId?: unknown };
  try { payload = await request.json(); } catch {
    return planError("invalid_checklist", "The next set request could not be read.", 400);
  }
  const revision = Number(payload.revision);
  const requestId = payload.requestId;
  if (typeof payload.planId !== "string" || !Number.isInteger(revision) || revision < 0
    || typeof requestId !== "string"
    || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId)) {
    return planError("invalid_checklist", "Provide the active plan, revision, and request ID.", 400);
  }
  const reader = readerId(request);
  await env.DB.prepare(
    "DELETE FROM checklist_advance_receipts WHERE created_at < datetime('now', '-30 days')",
  ).run();
  const receipt = await env.DB.prepare(
    `SELECT plan_id, expected_revision, resulting_revision, resulting_set_position, committed_on
     FROM checklist_advance_receipts WHERE reader_id = ? AND request_id = ?`,
  ).bind(reader.id, requestId).first<{
    plan_id: string; expected_revision: number; resulting_revision: number;
    resulting_set_position: number; committed_on: string;
  }>();
  if (receipt) {
    if (receipt.plan_id !== payload.planId || receipt.expected_revision !== revision) {
      return planError("idempotency_conflict", "That request ID was already used for another checklist.", 409);
    }
    let current: ReaderState;
    try { current = await readerState(env.DB, reader.id); } catch (error) { return planErrorResponse(error); }
    return json({ ok: true, idempotent: true, ...await currentReadingsPayload(env.DB, current) }, {
      headers: { "set-cookie": cookieHeader(reader.id, request) },
    });
  }
  let state: ReaderState;
  try { state = await readerState(env.DB, reader.id); } catch (error) { return planErrorResponse(error); }
  const { active, profile, today } = state;
  if (active && active.plan.id === payload.planId && active.plan.controls.checklist !== true) {
    return planError(
      "plan_control_unavailable",
      "Checklist pacing is unavailable for this plan.",
      400,
      { planId: active.plan.id, control: "checklist" },
    );
  }
  if (!active || active.plan.id !== payload.planId || active.row.pacing !== "manual"
    || profile.plan_revision !== revision) {
    return planError("stale_plan_state", "The checklist changed before the next set was started.", 409, {
      planId: profile.active_plan_id,
      revision: profile.plan_revision,
    });
  }
  const selections = selectionsFromProgress(active, today);
  const allChecked = selections.length > 0 && selections.every((reading) => active.checks.some((check) =>
    sameChecklistReading(check, checklistReadingKey(reading))));
  if (!allChecked) {
    return planError("checklist_incomplete", "Check every chapter before starting the next set.", 409);
  }
  const currentSet = active.row.day_position;
  const nextSet = currentSet + 1;
  const progressByTrack = new Map(active.progress.map((row) => [row.track_id, row]));
  const currentCheckSql = selections.map(() =>
    "(rpc.track_id = ? AND rpc.position = ? AND rpc.book_code = ? AND rpc.chapter = ?)").join(" OR ");
  const currentCheckArgs = selections.flatMap((reading) => {
    const key = checklistReadingKey(reading);
    return [key.trackId, key.position, key.bookCode, key.chapter];
  });
  const token = crypto.randomUUID();
  const guard = `EXISTS (
    SELECT 1 FROM readers r JOIN reader_plans rp
      ON rp.reader_id = r.id AND rp.plan_id = r.active_plan_id
    WHERE r.id = ? AND r.active_plan_id = ? AND r.plan_revision = ?
      AND r.time_zone = ? AND r.plan_write_token = ? AND rp.status = 'active'
      AND rp.pacing = 'manual' AND rp.day_position = ?
  )`;
  const guardArgs = [reader.id, active.plan.id, revision, profile.time_zone, token, currentSet];
  const statements: D1PreparedStatement[] = [env.DB.prepare(
    `UPDATE readers SET plan_write_token = ?
     WHERE id = ? AND active_plan_id = ? AND plan_revision = ? AND time_zone = ?
       AND plan_write_token IS NULL
       AND EXISTS (SELECT 1 FROM reader_plans rp WHERE rp.reader_id = readers.id
         AND rp.plan_id = readers.active_plan_id AND rp.status = 'active'
         AND rp.pacing = 'manual' AND rp.day_position = ?)
       AND (SELECT COUNT(*) FROM reader_plan_checks rpc
         WHERE rpc.reader_id = readers.id AND rpc.plan_id = readers.active_plan_id
           AND rpc.set_position = ? AND (${currentCheckSql})) = ?
       AND NOT EXISTS (SELECT 1 FROM delivery_claims dc WHERE dc.reader_id = readers.id
         AND dc.status IN ('reserved', 'attempted') AND dc.lease_expires_at > CURRENT_TIMESTAMP)`,
  ).bind(token, reader.id, active.plan.id, revision, profile.time_zone,
    currentSet, currentSet, ...currentCheckArgs, selections.length)];
  for (const track of active.plan.tracks) {
    const row = progressByTrack.get(track.id)!;
    const position = (row.position + 1) % track.entries.length;
    statements.push(env.DB.prepare(
      `UPDATE reader_plan_progress SET position = ?, anchor_date = ?, updated_at = CURRENT_TIMESTAMP
       WHERE reader_id = ? AND plan_id = ? AND track_id = ? AND position = ? AND ${guard}`,
    ).bind(position, today, reader.id, active.plan.id, track.id, row.position, ...guardArgs));
    if (active.plan.id === HORNER_PLAN.id) {
      statements.push(env.DB.prepare(
        `UPDATE progress SET position = ?, anchor_date = ?, updated_at = CURRENT_TIMESTAMP
         WHERE reader_id = ? AND list_id = ? AND position = ? AND ${guard}`,
      ).bind(position, today, reader.id, legacyListId(track), row.position, ...guardArgs));
    }
  }
  statements.push(env.DB.prepare(
    `DELETE FROM reader_plan_checks
     WHERE reader_id = ? AND plan_id = ? AND set_position = ? AND ${guard}`,
  ).bind(reader.id, active.plan.id, currentSet, ...guardArgs));
  statements.push(env.DB.prepare(
    `INSERT INTO checklist_advance_receipts
       (reader_id, request_id, plan_id, expected_revision, resulting_revision,
        resulting_set_position, committed_on)
     SELECT ?, ?, ?, ?, ?, ?, ? WHERE ${guard}`,
  ).bind(reader.id, requestId, active.plan.id, revision, revision + 1, nextSet, today, ...guardArgs));
  statements.push(env.DB.prepare(
    `UPDATE reader_plans SET day_position = ?, anchor_date = ?, updated_at = CURRENT_TIMESTAMP
     WHERE reader_id = ? AND plan_id = ? AND status = 'active' AND ${guard}`,
  ).bind(nextSet, today, reader.id, active.plan.id, ...guardArgs));
  statements.push(env.DB.prepare(
    `UPDATE readers SET plan_revision = plan_revision + 1, plan_write_token = NULL
     WHERE id = ? AND active_plan_id = ? AND plan_revision = ? AND time_zone = ?
       AND plan_write_token = ?
       AND EXISTS (SELECT 1 FROM reader_plans rp WHERE rp.reader_id = readers.id
         AND rp.plan_id = readers.active_plan_id AND rp.status = 'active'
         AND rp.pacing = 'manual' AND rp.day_position = ?)
       AND EXISTS (SELECT 1 FROM checklist_advance_receipts car WHERE car.reader_id = readers.id
         AND car.request_id = ? AND car.plan_id = ? AND car.expected_revision = ?)`,
  ).bind(reader.id, active.plan.id, revision, profile.time_zone, token,
    nextSet, requestId, active.plan.id, revision));
  const results = await env.DB.batch(statements);
  if (results.at(-1)?.meta.changes !== 1) {
    return planError("stale_plan_state", "The checklist changed before the next set was started.", 409);
  }
  const updated = await readerState(env.DB, reader.id);
  return json({ ok: true, ...await currentReadingsPayload(env.DB, updated) }, {
    headers: { "set-cookie": cookieHeader(reader.id, request) },
  });
}

async function savePositions(request: Request, env: RequestEnv): Promise<Response> {
  let payload: { positions?: unknown; planId?: unknown; revision?: unknown };
  try {
    payload = await request.json<{ positions?: unknown; planId?: unknown; revision?: unknown }>();
  } catch {
    return planError("invalid_progress", "The rotation could not be read.", 400);
  }
  const reader = readerId(request);
  let state: ReaderState;
  try {
    state = await readerState(env.DB, reader.id);
  } catch (error) {
    return planErrorResponse(error);
  }
  if (!state.active) return planError("no_active_plan", "Choose a reading plan before setting progress.", 409);

  const { active, profile, today } = state;
  if (active.row.pacing === "manual" || !active.plan.controls.startingPositions) {
    return planError(
      "plan_control_unavailable",
      "This reading plan does not support choosing starting positions.",
      400,
      { planId: active.plan.id, control: "startingPositions" },
    );
  }
  const positionsValue = payload.positions;
  const legacyArray = Array.isArray(positionsValue);
  let positions: number[];
  if (legacyArray) {
    if (active.plan.id !== HORNER_PLAN.id || positionsValue.length !== active.plan.tracks.length) {
      return planError("invalid_progress", "Choose one chapter for every active track.", 400);
    }
    if (profile.plan_switch_epoch !== 0) {
      return planError(
        "plan_revision_required",
        "Reload this profile before saving progress after a plan switch.",
        409,
      );
    }
    positions = positionsValue.map(Number);
  } else if (typeof positionsValue === "object" && positionsValue !== null) {
    if (payload.planId !== active.plan.id || payload.revision !== profile.plan_revision) {
      return planError("stale_plan_state", "The reading plan changed before this progress was saved.", 409, {
        planId: active.plan.id,
        revision: profile.plan_revision,
      });
    }
    const keyed = positionsValue as Record<string, unknown>;
    const expected = active.plan.tracks.map(({ id }) => id).sort();
    if (Object.keys(keyed).sort().join("\0") !== expected.join("\0")) {
      return planError("invalid_progress", "Provide one position for every active track.", 400);
    }
    positions = active.plan.tracks.map(({ id }) => Number(keyed[id]));
  } else {
    return planError("invalid_progress", "Choose one chapter for every active track.", 400);
  }
  const valid = positions.every((position, index) =>
    Number.isInteger(position) && position >= 0 && position < active.plan.tracks[index].entries.length,
  );
  if (!valid) return planError("invalid_progress", "One or more chapter selections are invalid.", 400);
  if (active.plan.kind === "finite" && positions.some((position) => position !== positions[0])) {
    return planError(
      "invalid_progress",
      "Every track in a finite plan must start on the same plan day.",
      400,
    );
  }
  const finiteDay = active.plan.kind === "finite" ? positions[0] : 0;
  const trackPositions = active.plan.kind === "finite"
    ? positions.map(() => 0)
    : positions;
  const trackAnchor = active.plan.kind === "finite"
    ? addCalendarDays(today, -finiteDay)
    : today;

  const revision = profile.plan_revision;
  const writeToken = crypto.randomUUID();
  const guard = `EXISTS (
    SELECT 1 FROM readers r
    JOIN reader_plans rp ON rp.reader_id = r.id AND rp.plan_id = r.active_plan_id
    WHERE r.id = ? AND r.active_plan_id = ? AND r.plan_revision = ?
      AND r.time_zone = ? AND r.plan_write_token = ? AND rp.status = 'active'
  )`;
  const statements: D1PreparedStatement[] = [env.DB.prepare(
    `UPDATE readers SET plan_write_token = ?
     WHERE id = ? AND active_plan_id = ? AND plan_revision = ? AND time_zone = ?
       AND plan_write_token IS NULL
       AND NOT EXISTS (SELECT 1 FROM delivery_claims dc WHERE dc.reader_id = readers.id
         AND dc.status IN ('reserved', 'attempted') AND dc.lease_expires_at > CURRENT_TIMESTAMP)`,
  ).bind(writeToken, reader.id, active.plan.id, revision, profile.time_zone)];
  statements.push(...active.plan.tracks.map((track, index) => env.DB.prepare(
    `UPDATE reader_plan_progress SET position = ?, anchor_date = ?, updated_at = CURRENT_TIMESTAMP
     WHERE reader_id = ? AND plan_id = ? AND track_id = ? AND ${guard}`,
  ).bind(
    trackPositions[index], trackAnchor, reader.id, active.plan.id, track.id,
    reader.id, active.plan.id, revision, profile.time_zone, writeToken,
  )));
  if (active.plan.id === HORNER_PLAN.id) {
    statements.push(...active.plan.tracks.map((track, index) => env.DB.prepare(
      `UPDATE progress SET position = ?, anchor_date = ?, updated_at = CURRENT_TIMESTAMP
       WHERE reader_id = ? AND list_id = ? AND ${guard}`,
    ).bind(
      positions[index], today, reader.id, legacyListId(track),
      reader.id, active.plan.id, revision, profile.time_zone, writeToken,
    )));
    // Starting-position changes replace the chapters represented by this set.
    // Remove checks for the superseded keys so they cannot accumulate or
    // interfere if the reader returns to checklist pacing on the same day.
    statements.push(env.DB.prepare(
      `DELETE FROM reader_plan_checks
       WHERE reader_id = ? AND plan_id = ? AND ${guard}`,
    ).bind(
      reader.id, active.plan.id,
      reader.id, active.plan.id, revision, profile.time_zone, writeToken,
    ));
  }
  statements.push(env.DB.prepare(
    `UPDATE reader_plans SET day_position = ?, anchor_date = ?, updated_at = CURRENT_TIMESTAMP
     WHERE reader_id = ? AND plan_id = ? AND status = 'active' AND ${guard}`,
  ).bind(
    finiteDay, today, reader.id, active.plan.id,
    reader.id, active.plan.id, revision, profile.time_zone, writeToken,
  ));
  statements.push(env.DB.prepare(
    `UPDATE readers SET plan_revision = plan_revision + 1, plan_write_token = NULL
     WHERE id = ? AND active_plan_id = ? AND plan_revision = ? AND time_zone = ?
       AND plan_write_token = ?
       AND EXISTS (
         SELECT 1 FROM reader_plans rp WHERE rp.reader_id = readers.id
           AND rp.plan_id = readers.active_plan_id AND rp.status = 'active'
       )`,
  ).bind(reader.id, active.plan.id, revision, profile.time_zone, writeToken));
  const results = await env.DB.batch(statements);
  if (results.at(-1)?.meta.changes !== 1) {
    return planError("stale_plan_state", "The reading plan changed before this progress was saved.", 409);
  }
  return json({ ok: true, date: today, planId: active.plan.id, planRevision: revision + 1 });
}

// Move the virtual clock behind every active track. A negative value means "I
// missed this many days" and moves the anchor forward; a positive value moves
// it back. Because anchors never move past today, the reader can return to the
// starting chapters they chose but cannot cycle into chapters before them.
async function adjustProgress(request: Request, env: RequestEnv): Promise<Response> {
  let payload: { days?: unknown; planId?: unknown; revision?: unknown };
  try {
    payload = await request.json<{ days?: unknown; planId?: unknown; revision?: unknown }>();
  } catch {
    return planError("invalid_progress", "The adjustment could not be read.", 400);
  }
  const days = Number(payload.days);
  if (!Number.isInteger(days) || days === 0 || Math.abs(days) > 3650) {
    return planError("invalid_progress", "Choose between 1 and 3,650 days.", 400);
  }

  const reader = readerId(request);
  let state: ReaderState;
  try {
    state = await readerState(env.DB, reader.id);
  } catch (error) {
    return planErrorResponse(error);
  }
  if (!state.active) return planError("no_active_plan", "Choose a reading plan before adjusting progress.", 409);
  const { profile, active, today } = state;
  if (active.row.pacing === "manual" || !active.plan.controls.shiftDays) {
    return planError(
      "plan_control_unavailable",
      "This reading plan does not support moving its reading day.",
      400,
      { planId: active.plan.id, control: "shiftDays" },
    );
  }
  const legacyAdjustment = payload.planId === undefined && payload.revision === undefined;
  if (legacyAdjustment && active.plan.id !== HORNER_PLAN.id) {
    return planError("invalid_progress", "Plan-aware adjustments require the active plan ID and revision.", 400);
  }
  if (legacyAdjustment && profile.plan_switch_epoch !== 0) {
    return planError(
      "plan_revision_required",
      "Reload this profile before adjusting progress after a plan switch.",
      409,
    );
  }
  if (!legacyAdjustment && (payload.planId === undefined || payload.revision === undefined)) {
    return planError("invalid_progress", "Provide both the active plan ID and revision.", 400);
  }
  if (
    (payload.planId !== undefined && payload.planId !== active.plan.id)
    || (payload.revision !== undefined && payload.revision !== profile.plan_revision)
  ) {
    return planError("stale_plan_state", "The reading plan changed before this adjustment was saved.", 409, {
      planId: active.plan.id,
      revision: profile.plan_revision,
    });
  }
  const available = rewindAvailable(active.progress, today);
  if (days < -available) {
    return planError("rewind_before_start", available === 0
        ? "You are already at your starting point."
        : `You can move back ${available} more ${available === 1 ? "day" : "days"}.`, 400, {
      rewindAvailable: available,
    });
  }
  const currentPlanDay = planDayPosition(active, today);
  const nextPlanDay = currentPlanDay + days;
  if (
    active.plan.kind === "finite"
    && (nextPlanDay < 0 || nextPlanDay >= active.plan.totalDays)
  ) {
    return planError(
      "plan_boundary",
      `This plan can only be adjusted between day 1 and day ${active.plan.totalDays}.`,
      400,
      { day: currentPlanDay + 1, totalDays: active.plan.totalDays },
    );
  }

  const anchorDelta = -days;
  const modifier = `${anchorDelta >= 0 ? "+" : ""}${anchorDelta} days`;
  const revision = profile.plan_revision;
  const writeToken = crypto.randomUUID();
  const guard = `EXISTS (
    SELECT 1 FROM readers r JOIN reader_plans rp
      ON rp.reader_id = r.id AND rp.plan_id = r.active_plan_id
    WHERE r.id = ? AND r.active_plan_id = ? AND r.plan_revision = ?
      AND r.time_zone = ? AND r.plan_write_token = ? AND rp.status = 'active'
  )`;
  const statements: D1PreparedStatement[] = [env.DB.prepare(
    `UPDATE readers SET plan_write_token = ?
     WHERE id = ? AND active_plan_id = ? AND plan_revision = ? AND time_zone = ?
       AND plan_write_token IS NULL
       AND NOT EXISTS (SELECT 1 FROM delivery_claims dc WHERE dc.reader_id = readers.id
         AND dc.status IN ('reserved', 'attempted') AND dc.lease_expires_at > CURRENT_TIMESTAMP)`,
  ).bind(writeToken, reader.id, active.plan.id, revision, profile.time_zone), env.DB.prepare(
    `UPDATE reader_plan_progress
     SET anchor_date = date(anchor_date, ?), updated_at = CURRENT_TIMESTAMP
     WHERE reader_id = ? AND plan_id = ? AND ${guard}`,
  ).bind(
    modifier, reader.id, active.plan.id,
    reader.id, active.plan.id, revision, profile.time_zone, writeToken,
  )];
  if (active.plan.id === HORNER_PLAN.id) {
    statements.push(env.DB.prepare(
      `UPDATE progress SET anchor_date = date(anchor_date, ?), updated_at = CURRENT_TIMESTAMP
       WHERE reader_id = ? AND ${guard}`,
    ).bind(modifier, reader.id, reader.id, active.plan.id, revision, profile.time_zone, writeToken));
  }
  // Materialize the plan clock independently from the track origins. This
  // keeps finite metadata and selection on one bounded day while preserving
  // the elapsed track anchors used for rewind.
  statements.push(env.DB.prepare(
    `UPDATE reader_plans
     SET day_position = ?, anchor_date = ?, updated_at = CURRENT_TIMESTAMP
     WHERE reader_id = ? AND plan_id = ? AND status = 'active' AND ${guard}`,
  ).bind(
    nextPlanDay, today, reader.id, active.plan.id,
    reader.id, active.plan.id, revision, profile.time_zone, writeToken,
  ));
  statements.push(env.DB.prepare(
    `UPDATE readers SET plan_revision = plan_revision + 1, plan_write_token = NULL
     WHERE id = ? AND active_plan_id = ? AND plan_revision = ? AND time_zone = ?
       AND plan_write_token = ?
       AND EXISTS (
         SELECT 1 FROM reader_plans rp WHERE rp.reader_id = readers.id
           AND rp.plan_id = readers.active_plan_id AND rp.status = 'active'
       )`,
  ).bind(reader.id, active.plan.id, revision, profile.time_zone, writeToken));
  const results = await env.DB.batch(statements);
  if (results.at(-1)?.meta.changes !== 1) {
    return planError("stale_plan_state", "The reading plan changed before this adjustment was saved.", 409);
  }

  const updatedState = await readerState(env.DB, reader.id);
  if (!updatedState.active || updatedState.active.plan.id !== active.plan.id) {
    return planError("stale_plan_state", "The reading plan changed before this adjustment was saved.", 409);
  }
  const translation = updatedState.profile.translation_preference;
  const readings = await attachVerses(env.DB, selectionsFromProgress(updatedState.active, today), translation);
  const selections = selectionsFromProgress(updatedState.active, today);
  return json({
    date: today,
    dateLabel: dateLabel(today),
    rewindAvailable: updatedState.active.row.pacing === "calendar"
      ? rewindAvailable(updatedState.active.progress, today)
      : 0,
    translation: TRANSLATIONS[translation],
    readings,
    plan: activePlanPayload(updatedState.active, today),
    checklist: checklistStatePayload(updatedState.active, today, selections),
    planRevision: revision + 1,
  }, { headers: { "set-cookie": cookieHeader(reader.id, request) } });
}

async function restartPlan(request: Request, env: RequestEnv): Promise<Response> {
  let payload: { planId?: unknown; revision?: unknown; requestId?: unknown };
  try { payload = await request.json(); } catch {
    return planError("invalid_progress", "The restart could not be read.", 400);
  }
  const revision = Number(payload.revision);
  if (typeof payload.planId !== "string" || !Number.isInteger(revision) || revision < 0
    || typeof payload.requestId !== "string"
    || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(payload.requestId)) {
    return planError("invalid_progress", "Provide the active plan ID, revision, and request ID.", 400);
  }
  const targetPlan = publishedPlanById(payload.planId);
  if (!targetPlan) {
    return planError("unknown_plan", "That reading plan is not in the published catalog.", 404, { planId: payload.planId });
  }
  const reader = readerId(request);
  await env.DB.prepare(
    "DELETE FROM plan_restart_receipts WHERE created_at < datetime('now', '-30 days')",
  ).run();
  const receipt = await env.DB.prepare(
    `SELECT plan_id, expected_revision, resulting_revision, committed_on
     FROM plan_restart_receipts WHERE reader_id = ? AND request_id = ?`,
  ).bind(reader.id, payload.requestId).first<{
    plan_id: string; expected_revision: number; resulting_revision: number; committed_on: string;
  }>();
  if (receipt) {
    if (receipt.plan_id !== payload.planId || receipt.expected_revision !== revision) {
      return planError("idempotency_conflict", "That restart request ID was already used for a different operation.", 409);
    }
    return json({ ok: true, idempotent: true, date: receipt.committed_on, planRevision: receipt.resulting_revision });
  }
  if (!targetPlan.controls.restart) {
    return planError(
      "plan_control_unavailable",
      "This reading plan does not support restarting.",
      400,
      { planId: targetPlan.id, control: "restart" },
    );
  }
  let state: ReaderState;
  try { state = await readerState(env.DB, reader.id); } catch (error) { return planErrorResponse(error); }
  const { active, profile, today } = state;
  const targetRow = state.planRows.find(({ plan_id }) => plan_id === payload.planId);
  const replacingActive = Boolean(active && active.plan.id !== payload.planId && targetRow?.status === "finished");
  if (active && active.plan.id !== payload.planId && !replacingActive) {
    return planError("stale_plan_state", "The reading plan changed before this restart was saved.", 409);
  }
  const restartingFinished = targetRow?.status === "finished" && (!active || replacingActive);
  if (!active && !restartingFinished) {
    return planError("invalid_plan_restart", "Only a finished finite plan can be read again.", 409);
  }
  if (profile.plan_revision !== revision) {
    return planError("stale_plan_state", "The reading plan changed before this restart was saved.", 409);
  }
  if (restartingFinished) {
    const storedProgress = await env.DB.prepare(
      "SELECT track_id FROM reader_plan_progress WHERE reader_id = ? AND plan_id = ? ORDER BY track_id",
    ).bind(reader.id, targetPlan.id).all<{ track_id: string }>();
    const catalogTracks = new Set(targetPlan.tracks.map(({ id }) => id));
    const unknown = storedProgress.results.find(({ track_id }) => !catalogTracks.has(track_id));
    if (unknown) {
      return planError(
        "malformed_progress",
        "The finished plan contains progress for a track that is no longer in the catalog.",
        409,
        { planId: targetPlan.id, trackId: unknown.track_id },
      );
    }
  }
  const token = crypto.randomUUID();
  const expectedActiveId = active?.plan.id ?? null;
  const switchingPlan = expectedActiveId !== targetPlan.id;
  const guard = `EXISTS (SELECT 1 FROM readers r WHERE r.id = ? AND r.active_plan_id IS ?
    AND r.plan_revision = ? AND r.time_zone = ? AND r.plan_write_token = ?)`;
  const statements: D1PreparedStatement[] = [env.DB.prepare(
    `UPDATE readers SET plan_write_token = ? WHERE id = ? AND active_plan_id IS ?
     AND plan_revision = ? AND time_zone = ? AND plan_write_token IS NULL
       AND NOT EXISTS (SELECT 1 FROM delivery_claims dc WHERE dc.reader_id = readers.id
         AND dc.status IN ('reserved', 'attempted') AND dc.lease_expires_at > CURRENT_TIMESTAMP)`,
  ).bind(token, reader.id, expectedActiveId, revision, profile.time_zone)];
  const guardArgs = [reader.id, expectedActiveId, revision, profile.time_zone, token];
  const outgoing = replacingActive && active ? outgoingPlanState(active, today) : null;
  if (active && outgoing) {
    const outgoingGuard = `${guard} AND EXISTS (
      SELECT 1 FROM reader_plans current_plan
      WHERE current_plan.reader_id = ? AND current_plan.plan_id = ? AND current_plan.status = 'active'
    )`;
    const outgoingGuardArgs = [...guardArgs, reader.id, active.plan.id];
    for (const item of outgoing.tracks) {
      statements.push(env.DB.prepare(
        `UPDATE reader_plan_progress SET position = ?, anchor_date = ?, updated_at = CURRENT_TIMESTAMP
         WHERE reader_id = ? AND plan_id = ? AND track_id = ? AND ${outgoingGuard}`,
      ).bind(item.position, today, reader.id, active.plan.id, item.track.id, ...outgoingGuardArgs));
    }
    if (active.plan.id === HORNER_PLAN.id) {
      for (const item of outgoing.tracks) {
        statements.push(env.DB.prepare(
          `UPDATE progress SET position = ?, anchor_date = ?, updated_at = CURRENT_TIMESTAMP
           WHERE reader_id = ? AND list_id = ? AND ${outgoingGuard}`,
        ).bind(item.position, today, reader.id, legacyListId(item.track), ...outgoingGuardArgs));
      }
    }
    statements.push(env.DB.prepare(
      `UPDATE reader_plans SET status = ?, day_position = ?, anchor_date = ?, completed_on = ?,
         updated_at = CURRENT_TIMESTAMP
       WHERE reader_id = ? AND plan_id = ? AND status = 'active' AND ${outgoingGuard}`,
    ).bind(outgoing.status, outgoing.dayPosition, today, outgoing.completedOn,
      reader.id, active.plan.id, ...outgoingGuardArgs));
  }
  statements.push(env.DB.prepare(
    `UPDATE reader_plans SET status = 'active', started_on = ?, day_position = 0,
       anchor_date = ?, completed_on = NULL, completion_notified_on = NULL, updated_at = CURRENT_TIMESTAMP
     WHERE reader_id = ? AND plan_id = ? AND ${guard}`,
  ).bind(today, today, reader.id, targetPlan.id, ...guardArgs));
  statements.push(...targetPlan.tracks.map((track) => env.DB.prepare(
    `INSERT INTO reader_plan_progress (reader_id, plan_id, track_id, position, anchor_date, completed_count, updated_at)
     SELECT ?, ?, ?, 0, ?, 0, CURRENT_TIMESTAMP WHERE ${guard}
     ON CONFLICT(reader_id, plan_id, track_id) DO UPDATE SET position = 0, anchor_date = excluded.anchor_date,
       completed_count = 0, updated_at = CURRENT_TIMESTAMP`,
  ).bind(reader.id, targetPlan.id, track.id, today, ...guardArgs)));
  statements.push(env.DB.prepare(
    `INSERT INTO plan_restart_receipts (
       reader_id, request_id, plan_id, expected_revision, resulting_revision, committed_on
     ) SELECT ?, ?, ?, ?, ?, ? WHERE ${guard}`,
  ).bind(
    reader.id, payload.requestId, targetPlan.id, revision, revision + 1, today, ...guardArgs,
  ));
  statements.push(env.DB.prepare(
    `UPDATE readers SET active_plan_id = ?, plan_revision = plan_revision + 1,
       plan_switch_epoch = plan_switch_epoch + ?, plan_write_token = NULL
     WHERE id = ? AND active_plan_id IS ? AND plan_revision = ? AND time_zone = ? AND plan_write_token = ?
       AND EXISTS (SELECT 1 FROM reader_plans rp WHERE rp.reader_id = readers.id
         AND rp.plan_id = ? AND rp.status = 'active' AND rp.day_position = 0 AND rp.started_on = ?)
       ${active && outgoing ? `AND EXISTS (SELECT 1 FROM reader_plans outgoing
         WHERE outgoing.reader_id = readers.id AND outgoing.plan_id = ?
           AND outgoing.status = ?)` : ""}
       AND EXISTS (SELECT 1 FROM plan_restart_receipts prr WHERE prr.reader_id = readers.id
         AND prr.request_id = ? AND prr.plan_id = ?
         AND prr.expected_revision = ? AND prr.resulting_revision = ?)`,
  ).bind(targetPlan.id, switchingPlan ? 1 : 0, reader.id, expectedActiveId, revision, profile.time_zone, token,
    targetPlan.id, today, ...(active && outgoing ? [active.plan.id, outgoing.status] : []),
    payload.requestId, targetPlan.id, revision, revision + 1));
  const results = await env.DB.batch(statements);
  if (results.at(-1)?.meta.changes !== 1) {
    return planError("stale_plan_state", "The reading plan changed before this restart was saved.", 409);
  }
  const updated = await readerState(env.DB, reader.id);
  return json({ ok: true, date: today, plan: updated.active ? activePlanPayload(updated.active, today) : null, planRevision: revision + 1 }, {
    headers: { "set-cookie": cookieHeader(reader.id, request) },
  });
}

async function finishPlan(request: Request, env: RequestEnv): Promise<Response> {
  let payload: { planId?: unknown; revision?: unknown; requestId?: unknown };
  try { payload = await request.json(); } catch {
    return planError("invalid_finish", "The finish request could not be read.", 400);
  }
  const revision = Number(payload.revision);
  const requestId = payload.requestId;
  if (typeof payload.planId !== "string" || !Number.isInteger(revision) || revision < 0
    || typeof requestId !== "string"
    || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId)) {
    return planError("invalid_finish", "Provide the active plan ID, revision, and request ID.", 400);
  }
  const reader = readerId(request);
  await env.DB.prepare("DELETE FROM plan_finish_receipts WHERE created_at < datetime('now', '-30 days')").run();
  const receipt = await env.DB.prepare(
    `SELECT plan_id, expected_revision, resulting_revision, completed_on
       FROM plan_finish_receipts WHERE reader_id = ? AND request_id = ?`,
  ).bind(reader.id, requestId).first<{
    plan_id: string; expected_revision: number; resulting_revision: number; completed_on: string;
  }>();
  if (receipt) {
    if (receipt.plan_id !== payload.planId || receipt.expected_revision !== revision) {
      return planError("idempotency_conflict", "That finish request ID was already used for different arguments.", 409);
    }
    return json({ ok: true, idempotent: true, date: receipt.completed_on,
      planRevision: receipt.resulting_revision });
  }
  let state: ReaderState;
  try { state = await readerState(env.DB, reader.id); } catch (error) { return planErrorResponse(error); }
  const { active, profile, today } = state;
  if (!active || active.plan.id !== payload.planId || profile.plan_revision !== revision) {
    return planError("stale_plan_state", "The reading plan changed before it could be finished.", 409,
      { planId: profile.active_plan_id, revision: profile.plan_revision });
  }
  const selection = selectPlanDay(active.plan, selectionProgress(active, today), today);
  if (active.plan.kind !== "finite" || selection.status !== "active"
    || planDayPosition(active, today) !== active.plan.totalDays - 1) {
    return planError("not_final_day", "This plan can be finished only on its final reading day.", 409);
  }
  const token = crypto.randomUUID();
  const guard = `EXISTS (SELECT 1 FROM readers r WHERE r.id = ? AND r.active_plan_id = ?
    AND r.plan_revision = ? AND r.time_zone = ? AND r.plan_write_token = ?)`;
  const statements: D1PreparedStatement[] = [env.DB.prepare(
    `UPDATE readers SET plan_write_token = ? WHERE id = ? AND active_plan_id = ?
       AND plan_revision = ? AND time_zone = ? AND plan_write_token IS NULL
       AND NOT EXISTS (SELECT 1 FROM delivery_claims dc WHERE dc.reader_id = readers.id
         AND dc.status IN ('reserved', 'attempted') AND dc.lease_expires_at > CURRENT_TIMESTAMP)`,
  ).bind(token, reader.id, active.plan.id, revision, profile.time_zone)];
  statements.push(env.DB.prepare(
    `UPDATE reader_plans SET status = 'finished', day_position = ?, anchor_date = ?,
       completed_on = ?, updated_at = CURRENT_TIMESTAMP
     WHERE reader_id = ? AND plan_id = ? AND status = 'active' AND ${guard}`,
  ).bind(active.plan.totalDays - 1, today, today, reader.id, active.plan.id,
    reader.id, active.plan.id, revision, profile.time_zone, token));
  for (const selected of selection.entries) {
    const track = active.plan.tracks[selected.trackIndex];
    statements.push(env.DB.prepare(
      `UPDATE reader_plan_progress SET position = ?, anchor_date = ?, completed_count = ?,
         updated_at = CURRENT_TIMESTAMP WHERE reader_id = ? AND plan_id = ? AND track_id = ? AND ${guard}`,
    ).bind(selected.position, today, track.entries.length, reader.id, active.plan.id, track.id,
      reader.id, active.plan.id, revision, profile.time_zone, token));
  }
  statements.push(env.DB.prepare(
    `INSERT INTO plan_finish_receipts
       (reader_id, request_id, plan_id, expected_revision, resulting_revision, completed_on)
     SELECT ?, ?, ?, ?, ?, ? WHERE ${guard}`,
  ).bind(reader.id, requestId, active.plan.id, revision, revision + 1, today,
    reader.id, active.plan.id, revision, profile.time_zone, token));
  statements.push(env.DB.prepare(
    `UPDATE readers SET active_plan_id = NULL, plan_revision = plan_revision + 1, plan_write_token = NULL
     WHERE id = ? AND active_plan_id = ? AND plan_revision = ? AND time_zone = ? AND plan_write_token = ?
       AND EXISTS (SELECT 1 FROM reader_plans rp WHERE rp.reader_id = readers.id
         AND rp.plan_id = ? AND rp.status = 'finished' AND rp.completed_on = ?)
       AND EXISTS (SELECT 1 FROM plan_finish_receipts pfr WHERE pfr.reader_id = readers.id
         AND pfr.request_id = ? AND pfr.plan_id = ? AND pfr.expected_revision = ?)`,
  ).bind(reader.id, active.plan.id, revision, profile.time_zone, token,
    active.plan.id, today, requestId, active.plan.id, revision));
  const results = await env.DB.batch(statements);
  if (results.at(-1)?.meta.changes !== 1) {
    return planError("stale_plan_state", "The reading plan changed before it could be finished.", 409);
  }
  const updated = await readerState(env.DB, reader.id);
  const latest = stateHistoryPayload(updated.planRows, updated.active, updated.today);
  return json({ ok: true, date: today, plan: null, planRevision: revision + 1, ...latest },
    { headers: { "set-cookie": cookieHeader(reader.id, request) } });
}

const switchGuard = (hasActive: boolean): string => hasActive
  ? `EXISTS (
      SELECT 1 FROM readers r
      WHERE r.id = ? AND r.active_plan_id = ? AND r.plan_revision = ?
        AND r.time_zone = ? AND r.plan_write_token = ?
    )`
  : `EXISTS (
      -- The token proves readerState observed no active row. Do not repeat that
      -- mutable condition here: creating the target parent must not invalidate
      -- the guarded track and legacy-progress inserts later in the same batch.
      SELECT 1 FROM readers r WHERE r.id = ? AND r.active_plan_id IS NULL
        AND r.plan_revision = ? AND r.time_zone = ? AND r.plan_write_token = ?
    )`;

const switchGuardValues = (
  id: string,
  profile: ReaderProfile,
  active: ActivePlanState | null,
  writeToken: string,
): unknown[] => active
  ? [id, active.plan.id, profile.plan_revision, profile.time_zone, writeToken]
  : [id, profile.plan_revision, profile.time_zone, writeToken];

async function switchPlan(request: Request, env: RequestEnv): Promise<Response> {
  let payload: { planId?: unknown; expectedPlanId?: unknown; revision?: unknown };
  try {
    payload = await request.json<{ planId?: unknown; expectedPlanId?: unknown; revision?: unknown }>();
  } catch {
    return planError("invalid_plan_switch", "The requested plan switch could not be read.", 400);
  }
  if (!("planId" in payload) || !("expectedPlanId" in payload)) {
    return planError("invalid_plan_switch", "Provide the current and requested plan IDs.", 400);
  }
  const targetId = payload.planId;
  const expectedPlanId = payload.expectedPlanId;
  const revision = Number(payload.revision);
  if (
    (targetId !== null && (typeof targetId !== "string" || targetId.trim().length === 0))
    || (expectedPlanId !== null && typeof expectedPlanId !== "string")
    || !Number.isInteger(revision)
    || revision < 0
  ) {
    return planError("invalid_plan_switch", "Provide valid plan IDs and a nonnegative revision.", 400);
  }

  const targetPlan = targetId === null ? null : publishedPlanById(targetId);
  if (targetId !== null && !targetPlan) {
    return planError("unknown_plan", "That reading plan is not in the published catalog.", 404, { planId: targetId });
  }

  const reader = readerId(request);
  let state: ReaderState;
  try {
    state = await readerState(env.DB, reader.id);
  } catch (error) {
    return planErrorResponse(error);
  }
  const { profile, active, today } = state;
  const currentId = active?.plan.id ?? null;
  if (targetId === currentId) {
    if (expectedPlanId !== currentId && revision + 1 === profile.plan_revision) {
      return json({
        ok: true,
        idempotent: true,
        date: today,
        plan: active ? activePlanPayload(active, today) : null,
        planRevision: profile.plan_revision,
      }, { headers: { "set-cookie": cookieHeader(reader.id, request) } });
    }
    return planError("plan_already_active", targetId === null
      ? "There is already no active reading plan."
      : "That reading plan is already active.", 409);
  }
  if (expectedPlanId !== currentId || revision !== profile.plan_revision) {
    return planError("stale_plan_state", "The active plan changed before this switch was saved.", 409, {
      planId: currentId,
      revision: profile.plan_revision,
    });
  }

  let targetRow: ReaderPlanRow | undefined;
  let targetProgress: PlanProgressRow[] = [];
  if (targetPlan) {
    const [targetRowResult, targetProgressResult] = await env.DB.batch([
      env.DB.prepare(
        `SELECT plan_id, status, started_on, day_position, anchor_date, completed_on, pacing
         FROM reader_plans WHERE reader_id = ? AND plan_id = ?`,
      ).bind(reader.id, targetPlan.id),
      env.DB.prepare(
        `SELECT track_id, position, anchor_date, completed_count
         FROM reader_plan_progress WHERE reader_id = ? AND plan_id = ? ORDER BY track_id`,
      ).bind(reader.id, targetPlan.id),
    ]);
    targetRow = targetRowResult.results[0] as ReaderPlanRow | undefined;
    targetProgress = targetProgressResult.results as PlanProgressRow[];
  }
  if (targetRow && targetRow.status !== "paused") {
    return planError(
      targetRow.status === "finished" ? "plan_already_finished" : "inconsistent_plan_state",
      targetRow.status === "finished"
        ? "A finished finite plan cannot be resumed."
        : "The requested plan is already active without matching the profile pointer.",
      409,
      { planId: targetRow.plan_id, status: targetRow.status },
    );
  }
  if (targetRow && targetPlan) {
    const rowsByTrack = new Map(targetProgress.map((row) => [row.track_id, row]));
    const malformed = targetRow.anchor_date === null
      || !validAnchorDate(targetRow.anchor_date, today)
      || !Number.isInteger(targetRow.day_position)
      || targetRow.day_position < 0
      || targetProgress.length !== targetPlan.tracks.length
      || targetProgress.some((row) => !targetPlan.tracks.some(({ id }) => id === row.track_id))
      || targetPlan.tracks.some((track) => {
        const row = rowsByTrack.get(track.id);
        return !row
          || row.anchor_date === null
          || !validAnchorDate(row.anchor_date, today)
          || !validStoredPosition(track, row.position)
          || (targetRow.pacing === "calendar"
            && !validStoredPosition(track, originPosition(track, row.position, targetRow.day_position)))
          || !Number.isInteger(row.completed_count)
          || row.completed_count < 0;
      });
    if (malformed) {
      return planError("malformed_progress", "The paused plan has incomplete or invalid track progress.", 409, {
        planId: targetPlan.id,
      });
    }
  } else if (!targetRow && targetProgress.length > 0) {
    return planError("inconsistent_plan_state", "The requested plan has progress without a plan row.", 409, {
      planId: targetPlan?.id,
    });
  }

  const outgoing = active ? outgoingPlanState(active, today) : null;
  const outgoingComplete = outgoing?.status === "finished";
  if (targetId === null && (!active || active.plan.kind !== "finite" || !outgoingComplete)) {
    return planError(
      "plan_not_complete",
      "Only a completed finite plan can leave the profile without an active plan.",
      409,
    );
  }

  const writeToken = crypto.randomUUID();
  const guard = switchGuard(Boolean(active));
  const guardValues = switchGuardValues(reader.id, profile, active, writeToken);
  const outgoingGuard = active
    ? `${guard} AND EXISTS (
        SELECT 1 FROM reader_plans current_plan
        WHERE current_plan.reader_id = ? AND current_plan.plan_id = ?
          AND current_plan.status = 'active'
      )`
    : guard;
  const outgoingGuardValues = active
    ? [...guardValues, reader.id, active.plan.id]
    : guardValues;
  const statements: D1PreparedStatement[] = [env.DB.prepare(
    `UPDATE readers SET plan_write_token = ?
     WHERE id = ? AND active_plan_id IS ? AND plan_revision = ? AND time_zone = ?
       AND plan_write_token IS NULL
       AND NOT EXISTS (SELECT 1 FROM delivery_claims dc WHERE dc.reader_id = readers.id
         AND dc.status IN ('reserved', 'attempted') AND dc.lease_expires_at > CURRENT_TIMESTAMP)`,
  ).bind(writeToken, reader.id, currentId, revision, profile.time_zone)];
  if (active && outgoing) {
    for (const item of outgoing.tracks) {
      statements.push(env.DB.prepare(
        `UPDATE reader_plan_progress
         SET position = ?, anchor_date = ?, updated_at = CURRENT_TIMESTAMP
         WHERE reader_id = ? AND plan_id = ? AND track_id = ? AND ${outgoingGuard}`,
      ).bind(
        item.position, today, reader.id, active.plan.id, item.track.id,
        ...outgoingGuardValues,
      ));
    }
    if (active.plan.id === HORNER_PLAN.id) {
      for (const item of outgoing.tracks) {
        statements.push(env.DB.prepare(
          `UPDATE progress SET position = ?, anchor_date = ?, updated_at = CURRENT_TIMESTAMP
           WHERE reader_id = ? AND list_id = ? AND ${outgoingGuard}`,
        ).bind(item.position, today, reader.id, legacyListId(item.track), ...outgoingGuardValues));
      }
    }
    statements.push(env.DB.prepare(
      `UPDATE reader_plans SET status = ?, day_position = ?, anchor_date = ?, completed_on = ?,
         updated_at = CURRENT_TIMESTAMP
       WHERE reader_id = ? AND plan_id = ? AND status = 'active' AND ${outgoingGuard}`,
    ).bind(
      outgoing.status,
      outgoing.dayPosition,
      today,
      outgoing.completedOn,
      reader.id,
      active.plan.id,
      ...outgoingGuardValues,
    ));
  }

  const resumedTracks = targetPlan && targetRow
    ? targetPlan.tracks.map((track) => {
      const row = targetProgress.find(({ track_id }) => track_id === track.id)!;
      const manual = targetRow.pacing === "manual";
      return {
        track,
        position: manual ? row.position : originPosition(track, row.position, targetRow.day_position),
        anchorDate: manual ? today : addCalendarDays(today, -targetRow.day_position),
        completedCount: row.completed_count,
      };
    })
    : [];
  if (targetPlan && targetRow) {
    for (const resumed of resumedTracks) {
      statements.push(env.DB.prepare(
        `UPDATE reader_plan_progress
         SET position = ?, anchor_date = ?, updated_at = CURRENT_TIMESTAMP
         WHERE reader_id = ? AND plan_id = ? AND track_id = ? AND ${guard}`,
      ).bind(
        resumed.position, resumed.anchorDate,
        reader.id, targetPlan.id, resumed.track.id,
        ...guardValues,
      ));
    }
    statements.push(env.DB.prepare(
      `UPDATE reader_plans SET status = 'active', anchor_date = ?, completed_on = NULL,
         updated_at = CURRENT_TIMESTAMP
       WHERE reader_id = ? AND plan_id = ? AND status = 'paused' AND ${guard}`,
    ).bind(today, reader.id, targetPlan.id, ...guardValues));
  } else if (targetPlan) {
    statements.push(env.DB.prepare(
      `INSERT INTO reader_plans (
         reader_id, plan_id, status, started_on, day_position, anchor_date, completed_on, updated_at
       ) SELECT ?, ?, 'active', ?, 0, ?, NULL, CURRENT_TIMESTAMP WHERE ${guard}`,
    ).bind(reader.id, targetPlan.id, today, today, ...guardValues));
    for (const track of targetPlan.tracks) {
      statements.push(env.DB.prepare(
        `INSERT INTO reader_plan_progress (
           reader_id, plan_id, track_id, position, anchor_date, completed_count, updated_at
         ) SELECT ?, ?, ?, 0, ?, 0, CURRENT_TIMESTAMP WHERE ${guard}`,
      ).bind(reader.id, targetPlan.id, track.id, today, ...guardValues));
    }
  }

  if (targetPlan?.id === HORNER_PLAN.id) {
    for (const track of HORNER_PLAN.tracks) {
      const resumed = resumedTracks.find((item) => item.track.id === track.id);
      const position = resumed?.position ?? 0;
      const anchorDate = resumed?.anchorDate ?? today;
      const completedCount = resumed?.completedCount ?? 0;
      statements.push(env.DB.prepare(
        `INSERT INTO progress (reader_id, list_id, position, anchor_date, completed_count, updated_at)
         SELECT ?, ?, ?, ?, ?, CURRENT_TIMESTAMP WHERE ${guard}
         ON CONFLICT (reader_id, list_id) DO UPDATE SET
           position = excluded.position, anchor_date = excluded.anchor_date,
           completed_count = excluded.completed_count, updated_at = excluded.updated_at`,
      ).bind(
        reader.id, legacyListId(track), position, anchorDate, completedCount,
        ...guardValues,
      ));
    }
  }

  // Pointer/revision CAS is last. Every preceding write is guarded by this
  // same expected tuple, and D1 rolls back the whole batch on a SQL failure.
  const targetActiveCheck = targetPlan
    ? `EXISTS (
         SELECT 1 FROM reader_plans rp WHERE rp.reader_id = readers.id
           AND rp.plan_id = ? AND rp.status = 'active'
       )`
    : `NOT EXISTS (
         SELECT 1 FROM reader_plans rp WHERE rp.reader_id = readers.id AND rp.status = 'active'
       )`;
  statements.push(env.DB.prepare(
    `UPDATE readers SET active_plan_id = ?, plan_revision = plan_revision + 1,
       plan_switch_epoch = plan_switch_epoch + 1, plan_write_token = NULL
     WHERE id = ? AND active_plan_id IS ? AND plan_revision = ? AND time_zone = ?
       AND plan_write_token = ?
       AND ${targetActiveCheck}`,
  ).bind(
    targetPlan?.id ?? null,
    reader.id,
    currentId,
    revision,
    profile.time_zone,
    writeToken,
    ...(targetPlan ? [targetPlan.id] : []),
  ));

  const results = await env.DB.batch(statements);
  if (results.at(-1)?.meta.changes !== 1) {
    return planError("stale_plan_state", "The active plan changed before this switch was saved.", 409);
  }
  const committedActive: ActivePlanState | null = targetPlan ? {
    plan: targetPlan,
    row: targetRow ? {
      ...targetRow,
      status: "active",
      anchor_date: today,
      completed_on: null,
      pacing: targetRow.pacing,
    } : {
      plan_id: targetPlan.id,
      status: "active",
      started_on: today,
      day_position: 0,
      anchor_date: today,
      completed_on: null,
      pacing: "calendar",
    },
    progress: targetRow
      ? resumedTracks.map(({ track, position, anchorDate, completedCount }) => ({
        track_id: track.id,
        position,
        anchor_date: anchorDate,
        completed_count: completedCount,
      }))
      : targetPlan.tracks.map((track) => ({
        track_id: track.id,
        position: 0,
        anchor_date: today,
        completed_count: 0,
      })),
    checks: [],
  } : null;
  return json({
    ok: true,
    date: today,
    plan: committedActive ? activePlanPayload(committedActive, today) : null,
    planRevision: revision + 1,
  }, { headers: { "set-cookie": cookieHeader(reader.id, request) } });
}

async function savePreferences(request: Request, env: RequestEnv): Promise<Response> {
  let payload: { fontPreference?: unknown; translationPreference?: unknown };
  try {
    payload = await request.json<{ fontPreference?: unknown; translationPreference?: unknown }>();
  } catch {
    return json({ error: "The font preference could not be read." }, { status: 400 });
  }
  const hasFont = payload.fontPreference !== undefined;
  const hasTranslation = payload.translationPreference !== undefined;
  if (!hasFont && !hasTranslation) return json({ error: "Choose a preference to save." }, { status: 400 });
  if (hasFont && (typeof payload.fontPreference !== "string" || !FONT_PREFERENCES.has(payload.fontPreference as FontPreference))) {
    return json({ error: "Choose one of the available fonts." }, { status: 400 });
  }
  if (hasTranslation && (typeof payload.translationPreference !== "string" || !TRANSLATION_PREFERENCES.has(payload.translationPreference as TranslationPreference))) {
    return json({ error: "Choose one of the available translations." }, { status: 400 });
  }
  const reader = readerId(request);
  await ensureReader(env.DB, reader.id);
  const statements = [];
  if (hasFont) statements.push(env.DB.prepare("UPDATE readers SET font_preference = ? WHERE id = ?").bind(payload.fontPreference, reader.id));
  if (hasTranslation) statements.push(env.DB.prepare("UPDATE readers SET translation_preference = ? WHERE id = ?").bind(payload.translationPreference, reader.id));
  await env.DB.batch(statements);
  return json({ ok: true, fontPreference: payload.fontPreference, translationPreference: payload.translationPreference });
}

async function saveSchedule(request: Request, env: RequestEnv): Promise<Response> {
  let payload: { timeZone?: unknown; deliveryHour?: unknown };
  try {
    payload = await request.json<{ timeZone?: unknown; deliveryHour?: unknown }>();
  } catch {
    return json({ error: "That time could not be read." }, { status: 400 });
  }
  const timeZone = normalizeTimeZone(payload.timeZone);
  if (!timeZone) return json({ error: "Choose your time zone." }, { status: 400 });
  const deliveryHour = Number(payload.deliveryHour);
  if (!Number.isInteger(deliveryHour) || deliveryHour < 0 || deliveryHour > 23) {
    return json({ error: "Choose a delivery time." }, { status: 400 });
  }

  const reader = readerId(request);
  await ensureReader(env.DB, reader.id);
  try {
    await rebaseReaderTimeZone(env.DB, reader.id, timeZone);
  } catch (error) {
    return planErrorResponse(error);
  }
  await env.DB.prepare(
    "UPDATE readers SET delivery_hour = ? WHERE id = ?",
  ).bind(deliveryHour, reader.id).run();
  return json({ ok: true, timeZone, deliveryHour });
}

const ONBOARDING_ANSWERS = new Set(["seen", "completed", "skipped"]);

// The walkthrough reports how it went so the outcome can be read straight off
// the readers table: NULL never started, 'seen' started and walked away,
// 'completed' and 'skipped' answered. 'seen' is written when the sheet rises
// and never overwrites an answer.
async function saveOnboarding(request: Request, env: RequestEnv): Promise<Response> {
  let payload: { answer?: unknown };
  try {
    payload = await request.json<{ answer?: unknown }>();
  } catch {
    return json({ error: "The answer could not be read." }, { status: 400 });
  }
  if (typeof payload.answer !== "string" || !ONBOARDING_ANSWERS.has(payload.answer)) {
    return json({ error: "Unknown onboarding answer." }, { status: 400 });
  }
  const reader = readerId(request);
  await ensureReader(env.DB, reader.id);
  await env.DB.prepare(
    payload.answer === "seen"
      ? "UPDATE readers SET onboarding = ? WHERE id = ? AND onboarding IS NULL"
      : "UPDATE readers SET onboarding = ? WHERE id = ?",
  ).bind(payload.answer, reader.id).run();
  return json({ ok: true });
}

type DeliveryPayload = {
  enabled?: unknown;
  contentPreference?: unknown;
  /** Legacy installed shells saved the shared schedule with email settings. */
  timeZone?: unknown;
  deliveryHour?: unknown;
};

async function saveEmailSettings(request: Request, env: RequestEnv): Promise<Response> {
  let payload: DeliveryPayload;
  try {
    payload = await request.json<DeliveryPayload>();
  } catch {
    return json({ error: "Your delivery settings could not be read." }, { status: 400 });
  }
  if (typeof payload.enabled !== "boolean") {
    return json({ error: "Choose whether the daily email is on." }, { status: 400 });
  }
  if (typeof payload.contentPreference !== "string" || !EMAIL_CONTENT_PREFERENCES.has(payload.contentPreference as EmailContentPreference)) {
    return json({ error: "Choose what the email should contain." }, { status: 400 });
  }
  const reader = readerId(request);
  await ensureReader(env.DB, reader.id);
  const profile = await env.DB.prepare("SELECT email FROM readers WHERE id = ?").bind(reader.id).first<{ email: string | null }>();
  if (!profile?.email) return json({ error: "Add your email before turning on delivery." }, { status: 400 });
  const hasLegacySchedule = payload.timeZone !== undefined || payload.deliveryHour !== undefined;
  let timeZone: string | null = null;
  let deliveryHour: number | null = null;
  if (hasLegacySchedule) {
    timeZone = normalizeTimeZone(payload.timeZone);
    if (!timeZone) return json({ error: "Choose your time zone." }, { status: 400 });
    deliveryHour = Number(payload.deliveryHour);
    if (!Number.isInteger(deliveryHour) || deliveryHour < 0 || deliveryHour > 23) {
      return json({ error: "Choose a delivery time." }, { status: 400 });
    }
    try {
      await rebaseReaderTimeZone(env.DB, reader.id, timeZone);
    } catch (error) {
      return planErrorResponse(error);
    }
  }
  await env.DB.prepare(
    `UPDATE readers SET emails_enabled = ?, email_content_preference = ?,
       delivery_hour = COALESCE(?, delivery_hour)
     WHERE id = ?`,
  ).bind(Number(payload.enabled), payload.contentPreference, deliveryHour, reader.id).run();
  return json({
    ok: true,
    emailsEnabled: payload.enabled,
    emailContentPreference: payload.contentPreference,
    ...(hasLegacySchedule ? { timeZone, deliveryHour } : {}),
  });
}

async function saveKindleSettings(request: Request, env: RequestEnv): Promise<Response> {
  let payload: { kindleAddresses?: unknown; enabled?: unknown; senderConfirmed?: unknown };
  try {
    payload = await request.json<{ kindleAddresses?: unknown; enabled?: unknown; senderConfirmed?: unknown }>();
  } catch {
    return json({ error: "The Kindle settings could not be read." }, { status: 400 });
  }
  if (typeof payload.enabled !== "boolean" || typeof payload.senderConfirmed !== "boolean") {
    return json({ error: "Choose whether Kindle delivery is on and confirm the approved sender." }, { status: 400 });
  }
  if (!Array.isArray(payload.kindleAddresses)) {
    return json({ error: "Add at least one Kindle address." }, { status: 400 });
  }
  if (payload.kindleAddresses.length > MAX_KINDLE_ADDRESSES) {
    return json({ error: `You can add up to ${MAX_KINDLE_ADDRESSES} Kindle addresses.` }, { status: 400 });
  }
  const emails = normalizeKindleEmails(payload.kindleAddresses);
  if (!emails) {
    return json({ error: "Every Kindle address must end in @kindle.com." }, { status: 400 });
  }
  if (payload.enabled && (emails.length === 0 || !payload.senderConfirmed)) {
    return json({ error: "Add a Kindle address and approve the sender before turning delivery on." }, { status: 400 });
  }

  const reader = readerId(request);
  await ensureReader(env.DB, reader.id);
  const current = await env.DB.prepare(
    "SELECT email FROM kindle_addresses WHERE reader_id = ?",
  ).bind(reader.id).all<{ email: string }>();
  const next = new Set(emails);
  const statements = current.results
    .filter(({ email }) => !next.has(email))
    .map(({ email }) => env.DB.prepare(
      "DELETE FROM kindle_addresses WHERE reader_id = ? AND email = ?",
    ).bind(reader.id, email));
  statements.push(...emails.map((email, index) => env.DB.prepare(
    `INSERT INTO kindle_addresses (reader_id, email, sort_order) VALUES (?, ?, ?)
     ON CONFLICT(reader_id, email) DO UPDATE SET sort_order = excluded.sort_order`,
  ).bind(reader.id, email, index)));
  // Keep the original column in step for a safe rollback to the single-address
  // code. The new table is authoritative and owns all future delivery markers.
  statements.push(env.DB.prepare(
    `UPDATE readers SET kindle_email = ?, kindle_enabled = ?, kindle_sender_confirmed = ? WHERE id = ?`,
  ).bind(emails[0] ?? null, Number(payload.enabled), Number(payload.senderConfirmed), reader.id));
  await env.DB.batch(statements);
  return json({ ok: true, kindleAddresses: emails, kindleEnabled: payload.enabled });
}

const sameOrigin = (request: Request): boolean => {
  const origin = request.headers.get("origin");
  return !origin || origin === new URL(request.url).origin;
};

async function emailPreview(request: Request, env: RequestEnv): Promise<Response> {
  const reader = readerId(request);
  const profile = await readerRow(env.DB, reader.id);
  const today = localDate(profile?.time_zone ?? DEFAULT_TIME_ZONE);
  const translation = profile?.translation_preference ?? DEFAULT_TRANSLATION;
  const baseUrl = (env.APP_URL ?? new URL(request.url).origin).replace(/\/$/, "");
  const delivery = await deliveryReadingsForReader(env.DB, reader.id, today, translation);
  if (!delivery) return json({ error: "There is no scheduled reading for this profile." }, { status: 409 });
  const content = readingEmail({
    dateLabel: dateLabel(today),
    ...delivery,
    appUrl: `${baseUrl}/r/${reader.id}`,
    fontPreference: profile?.font_preference ?? DEFAULT_FONT,
    translation: TRANSLATIONS[translation],
    contentPreference: profile?.email_content_preference ?? "link",
  });
  return new Response(content.html, {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "private, no-store",
    },
  });
}

async function kindleContent(request: Request, env: RequestEnv): Promise<ReturnType<typeof kindleDocument>> {
  const reader = readerId(request);
  const profile = await readerRow(env.DB, reader.id);
  const today = localDate(profile?.time_zone ?? DEFAULT_TIME_ZONE);
  const translation = profile?.translation_preference ?? DEFAULT_TRANSLATION;
  const delivery = await deliveryReadingsForReader(env.DB, reader.id, today, translation);
  if (!delivery) throw new PlanStateError("no_scheduled_reading", "There is no scheduled reading for this profile.", 409);
  return kindleDocument({
    date: today,
    dateLabel: dateLabel(today),
    ...delivery,
    translation: TRANSLATIONS[translation],
  });
}

async function kindlePreview(request: Request, env: RequestEnv): Promise<Response> {
  let content: ReturnType<typeof kindleDocument>;
  try {
    content = await kindleContent(request, env);
  } catch (error) {
    return planErrorResponse(error);
  }
  return new Response(content.html, {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "content-disposition": `inline; filename="${content.filename}"`,
      "cache-control": "private, no-store",
    },
  });
}

async function sendKindleDocument(env: RequestEnv, to: string, content: ReturnType<typeof kindleDocument>): Promise<void> {
  const from = kindleSender(env);
  if (!env.EMAIL || !from) throw new Error("Kindle email delivery is not configured.");
  await env.EMAIL.send({
    to,
    from,
    subject: content.title,
    text: `Your reading for ${content.title.replace("Read the Bible — ", "")} is attached.`,
    html: `<p>Your daily reading is attached as a Kindle document.</p>`,
    attachments: [{
      // Raw bytes, not a base64 string: the Email Service forwards string
      // content as the literal file, which put a wall of base64 on the Kindle.
      content: new TextEncoder().encode(content.html).buffer as ArrayBuffer,
      filename: content.filename,
      type: "text/html; charset=utf-8",
      disposition: "attachment",
    }],
  });
}

async function sendKindleTest(request: Request, env: RequestEnv): Promise<Response> {
  const reader = readerId(request);
  await ensureReader(env.DB, reader.id);
  const [profile, addresses] = await Promise.all([
    env.DB.prepare(
      "SELECT kindle_sender_confirmed FROM readers WHERE id = ?",
    ).bind(reader.id).first<{ kindle_sender_confirmed: number }>(),
    env.DB.prepare(
      "SELECT email FROM kindle_addresses WHERE reader_id = ? ORDER BY sort_order, created_at, email",
    ).bind(reader.id).all<{ email: string }>(),
  ]);
  if (addresses.results.length === 0 || profile?.kindle_sender_confirmed !== 1) {
    return json({ error: "Save a Kindle address and confirm the approved sender first." }, { status: 400 });
  }
  if (!env.EMAIL || !kindleSender(env)) {
    return json({ error: "Kindle sending is not configured on this Worker yet." }, { status: 503 });
  }
  let content: ReturnType<typeof kindleDocument>;
  try {
    content = await kindleContent(request, env);
  } catch (error) {
    return planErrorResponse(error);
  }
  const deliveries = await Promise.allSettled(
    addresses.results.map(({ email }) => sendKindleDocument(env, email, content)),
  );
  const sent = deliveries.filter(({ status }) => status === "fulfilled").length;
  deliveries.forEach((delivery, index) => {
    if (delivery.status === "rejected") {
      console.error(`Kindle test failed for reader ${reader.id} at ${addresses.results[index].email}`, delivery.reason);
    }
  });
  if (sent !== deliveries.length) {
    return json({ error: `Sent to ${sent} of ${deliveries.length} Kindle addresses.` }, { status: 502 });
  }
  return json({ ok: true, sent });
}

// A browser hands back exactly what PushSubscription.toJSON() produced, so the
// shape is known and can be held to it: an https endpoint, a 65-byte public
// point, and a 16-byte auth secret. Anything else would only fail later, in the
// cron, where nobody is watching.
const normalizePushSubscription = (value: unknown): PushSubscriptionRecord | null => {
  if (typeof value !== "object" || value === null) return null;
  const { endpoint, keys } = value as { endpoint?: unknown; keys?: unknown };
  if (typeof endpoint !== "string" || endpoint.length === 0 || endpoint.length > 1024) return null;
  try {
    if (new URL(endpoint).protocol !== "https:") return null;
  } catch {
    return null;
  }
  if (typeof keys !== "object" || keys === null) return null;
  const { p256dh, auth } = keys as { p256dh?: unknown; auth?: unknown };
  if (typeof p256dh !== "string" || typeof auth !== "string") return null;
  try {
    if (decodeBase64Url(p256dh).length !== 65 || decodeBase64Url(auth).length !== 16) return null;
  } catch {
    return null;
  }
  return { endpoint, p256dh, auth };
};

const vapidKeys = (env: RequestEnv): VapidKeys | null =>
  env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY
    ? { publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY }
    : null;

// The browser cannot subscribe without this, and it is public by definition.
const getPushKey = (env: RequestEnv): Response => json({ key: env.VAPID_PUBLIC_KEY ?? null });

async function subscribePush(request: Request, env: RequestEnv): Promise<Response> {
  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return json({ error: "That notification subscription could not be read." }, { status: 400 });
  }
  const subscription = normalizePushSubscription(payload);
  if (!subscription) return json({ error: "That notification subscription could not be read." }, { status: 400 });
  if (!vapidKeys(env)) return json({ error: "Notifications are not switched on for this site yet." }, { status: 503 });

  const reader = readerId(request);
  await ensureReader(env.DB, reader.id);
  // A browser may hand back the same endpoint with rotated keys, and a device
  // can change hands between cookies, so the endpoint is the identity and the
  // rest is overwritten. last_pushed_on survives on purpose: resubscribing is
  // not a reason to be notified twice in a day.
  await env.DB.prepare(
    `INSERT INTO push_subscriptions (id, reader_id, endpoint, p256dh, auth) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(endpoint) DO UPDATE SET
       reader_id = excluded.reader_id, p256dh = excluded.p256dh, auth = excluded.auth`,
  ).bind(crypto.randomUUID(), reader.id, subscription.endpoint, subscription.p256dh, subscription.auth).run();
  return json({ ok: true }, { headers: { "set-cookie": cookieHeader(reader.id, request) } });
}

async function unsubscribePush(request: Request, env: RequestEnv): Promise<Response> {
  let payload: { endpoint?: unknown };
  try {
    payload = await request.json<{ endpoint?: unknown }>();
  } catch {
    return json({ error: "That notification subscription could not be read." }, { status: 400 });
  }
  if (typeof payload.endpoint !== "string" || payload.endpoint.length === 0) {
    return json({ error: "That notification subscription could not be read." }, { status: 400 });
  }
  const reader = readerId(request);
  await env.DB.prepare("DELETE FROM push_subscriptions WHERE endpoint = ? AND reader_id = ?")
    .bind(payload.endpoint, reader.id).run();
  return json({ ok: true });
}

// A reader checking that notifications actually reach this device. The test
// goes only to the subscription this browser handed over, and only if it is
// this reader's; last_pushed_on is left alone, so the morning's real
// notification still arrives.
async function sendPushTest(request: Request, env: RequestEnv): Promise<Response> {
  const keys = vapidKeys(env);
  if (!keys) return json({ error: "Notifications are not switched on for this site yet." }, { status: 503 });
  let payload: { endpoint?: unknown };
  try {
    payload = await request.json<{ endpoint?: unknown }>();
  } catch {
    return json({ error: "That notification subscription could not be read." }, { status: 400 });
  }
  if (typeof payload.endpoint !== "string" || payload.endpoint.length === 0) {
    return json({ error: "This browser holds no subscription. Turn notifications on first." }, { status: 400 });
  }
  const reader = readerId(request);
  const target = await env.DB.prepare(
    "SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE endpoint = ? AND reader_id = ?",
  ).bind(payload.endpoint, reader.id).first<{ id: string } & PushSubscriptionRecord>();
  if (!target) {
    return json({ error: "This device is not subscribed. Turn notifications off and on again." }, { status: 404 });
  }

  let result;
  try {
    result = await sendPush(target, {
      title: "Test notification",
      body: "Notifications are working. Your reading will knock like this each morning.",
      url: "/",
      tag: "test-notification",
    }, keys, `mailto:${env.EMAIL_FROM ?? "from@readthebible.nyc"}`);
  } catch (error) {
    // Encryption or the fetch itself blew up — a server problem, not the
    // subscription's. Logged with the cause so the tail names the culprit.
    console.error(`Push test threw for reader ${reader.id}`, error);
    return json({ error: "The test could not be built on the server. This is our bug, not your device's." }, { status: 500 });
  }

  if (!result.ok) {
    if (result.gone) {
      await env.DB.prepare("DELETE FROM push_subscriptions WHERE id = ?").bind(target.id).run();
      return json({ error: "The push service says this subscription is gone. Turn notifications off and on again." }, { status: 410 });
    }
    console.error(`Push test refused with ${result.status}: ${result.detail}`);
    return json({ error: "The push service refused the test. Try again in a moment." }, { status: 502 });
  }
  return json({ ok: true });
}

const DELIVERY_BATCH = 100;
type DeliverySurface = "email" | "kindle" | "push" | "completion";

const pruneDeliveryClaims = (db: D1Executor): Promise<D1Result> => db.prepare(
  `DELETE FROM delivery_claims
   WHERE claimed_at < datetime('now', '-35 days')
     AND NOT (status IN ('reserved', 'attempted') AND lease_expires_at > CURRENT_TIMESTAMP)`,
).run();

async function claimDailyDelivery(
  db: D1Executor,
  surface: Exclude<DeliverySurface, "completion">,
  destinationId: string,
  today: string,
  readerId: string,
  context: DeliveryContext,
): Promise<boolean> {
  const insert = db.prepare(
    `INSERT INTO delivery_claims (
       surface, destination_id, delivery_date, reader_id, plan_id, plan_revision,
       status, claimed_at, lease_expires_at
     )
     SELECT ?, ?, ?, r.id, r.active_plan_id, r.plan_revision,
            'reserved', CURRENT_TIMESTAMP, datetime('now', '+10 minutes')
     FROM readers r JOIN reader_plans rp
       ON rp.reader_id = r.id AND rp.plan_id = r.active_plan_id
     WHERE r.id = ? AND r.active_plan_id = ? AND r.plan_revision = ?
       AND r.plan_write_token IS NULL AND rp.status = 'active'
     ON CONFLICT(surface, destination_id, delivery_date) DO UPDATE SET
       reader_id = excluded.reader_id, plan_id = excluded.plan_id,
       plan_revision = excluded.plan_revision, status = 'reserved',
       claimed_at = CURRENT_TIMESTAMP, lease_expires_at = datetime('now', '+10 minutes'),
       finished_at = NULL
     WHERE delivery_claims.status = 'reserved'
       AND delivery_claims.lease_expires_at <= CURRENT_TIMESTAMP`,
  ).bind(surface, destinationId, today, readerId, context.planId, context.planRevision);
  const result = await insert.run();
  return result.meta.changes === 1;
}

async function beginDailyDeliveryAttempt(
  db: D1Executor,
  surface: Exclude<DeliverySurface, "completion">,
  destinationId: string,
  today: string,
  readerId: string,
  context: DeliveryContext,
  markerDestinationId = destinationId,
): Promise<boolean> {
  const attempt = db.prepare(
    `UPDATE delivery_claims SET status = 'attempted', lease_expires_at = datetime('now', '+10 minutes')
     WHERE surface = ? AND destination_id = ? AND delivery_date = ?
       AND reader_id = ? AND plan_id = ? AND plan_revision = ?
       AND status = 'reserved' AND lease_expires_at > CURRENT_TIMESTAMP`,
  ).bind(surface, destinationId, today, readerId, context.planId, context.planRevision);
  const attemptGuard = `EXISTS (
    SELECT 1 FROM delivery_claims dc WHERE dc.surface = ? AND dc.destination_id = ?
      AND dc.delivery_date = ? AND dc.reader_id = ? AND dc.plan_id = ?
      AND dc.plan_revision = ? AND dc.status = 'attempted'
      AND dc.lease_expires_at > CURRENT_TIMESTAMP
  )`;
  const marker = surface === "email"
    ? db.prepare(`UPDATE readers SET last_emailed_on = ? WHERE id = ? AND ${attemptGuard}`).bind(
      today, readerId, surface, destinationId, today, readerId, context.planId, context.planRevision,
    )
    : surface === "kindle"
      ? db.prepare(
        `UPDATE kindle_addresses SET last_kindle_emailed_on = ?
         WHERE reader_id = ? AND email = ? AND ${attemptGuard}`,
      ).bind(
        today, readerId, markerDestinationId,
        surface, destinationId, today, readerId, context.planId, context.planRevision,
      )
      : db.prepare(`UPDATE push_subscriptions SET last_pushed_on = ? WHERE id = ? AND ${attemptGuard}`).bind(
        today, destinationId, surface, destinationId, today, readerId, context.planId, context.planRevision,
      );
  const results = await db.batch([attempt, marker]);
  return results[0].meta.changes === 1 && results[1].meta.changes === 1;
}

const finishDeliveryClaim = (
  db: D1Executor,
  surface: DeliverySurface,
  destinationId: string,
  today: string,
  status: "sent" | "failed",
): Promise<D1Result> => db.prepare(
  `UPDATE delivery_claims SET status = ?, finished_at = CURRENT_TIMESTAMP
   WHERE surface = ? AND destination_id = ? AND delivery_date = ? AND status = 'attempted'`,
).bind(status, surface, destinationId, today).run();

async function claimCompletion(
  db: D1Executor,
  reader: CompletionReader,
  today: string,
): Promise<boolean> {
  const destinationId = `${reader.reader_id}:${reader.plan_id}`;
  const result = await db.prepare(
      `INSERT INTO delivery_claims (
         surface, destination_id, delivery_date, reader_id, plan_id, plan_revision,
         status, claimed_at, lease_expires_at
       )
       SELECT 'completion', ?, ?, r.id, ?, r.plan_revision,
              'reserved', CURRENT_TIMESTAMP, datetime('now', '+10 minutes') FROM readers r
       WHERE r.id = ? AND r.active_plan_id IS NULL AND r.plan_revision = ?
         AND r.plan_write_token IS NULL
         AND EXISTS (
           SELECT 1 FROM reader_plans rp WHERE rp.reader_id = r.id AND rp.plan_id = ?
             AND rp.status = 'finished' AND rp.completion_notified_on IS NULL
         )
       ON CONFLICT(surface, destination_id, delivery_date) DO UPDATE SET
         reader_id = excluded.reader_id, plan_id = excluded.plan_id,
         plan_revision = excluded.plan_revision, status = 'reserved',
         claimed_at = CURRENT_TIMESTAMP, lease_expires_at = datetime('now', '+10 minutes'),
         finished_at = NULL
       WHERE delivery_claims.status = 'reserved'
         AND delivery_claims.lease_expires_at <= CURRENT_TIMESTAMP`,
    ).bind(destinationId, today, reader.plan_id, reader.reader_id, reader.plan_revision, reader.plan_id).run();
  return result.meta.changes === 1;
}

async function beginCompletionAttempt(db: D1Executor, reader: CompletionReader, today: string): Promise<boolean> {
  const destinationId = `${reader.reader_id}:${reader.plan_id}`;
  const results = await db.batch([
    db.prepare(
      `UPDATE delivery_claims SET status = 'attempted', lease_expires_at = datetime('now', '+10 minutes')
       WHERE surface = 'completion' AND destination_id = ? AND delivery_date = ?
         AND reader_id = ? AND plan_id = ? AND plan_revision = ?
         AND status = 'reserved' AND lease_expires_at > CURRENT_TIMESTAMP`,
    ).bind(destinationId, today, reader.reader_id, reader.plan_id, reader.plan_revision),
    db.prepare(
      `UPDATE reader_plans SET completion_notified_on = ?, updated_at = CURRENT_TIMESTAMP
       WHERE reader_id = ? AND plan_id = ? AND status = 'finished' AND completion_notified_on IS NULL
         AND EXISTS (
           SELECT 1 FROM readers r WHERE r.id = ? AND r.active_plan_id IS NULL
             AND r.plan_revision = ? AND r.plan_write_token IS NULL
         )
         AND EXISTS (
           SELECT 1 FROM delivery_claims dc WHERE dc.surface = 'completion'
             AND dc.destination_id = ? AND dc.delivery_date = ? AND dc.status = 'attempted'
             AND dc.lease_expires_at > CURRENT_TIMESTAMP
         )`,
    ).bind(
      today, reader.reader_id, reader.plan_id, reader.reader_id, reader.plan_revision,
      destinationId, today,
    ),
  ]);
  return results[0].meta.changes === 1 && results[1].meta.changes === 1;
}

// Fetch due readers in batches, skipping ones already attempted this run so a
// send failure cannot re-select the same rows and loop forever.
async function forEachDueReader<T extends { id: string }>(
  db: D1Executor,
  query: string,
  today: string,
  deliver: (reader: T) => Promise<void>,
): Promise<void> {
  const attempted = new Set<string>();
  while (true) {
    const batch = (await db.prepare(query).bind(today).all<T>()).results;
    const due = batch.filter((reader) => !attempted.has(reader.id));
    if (due.length === 0) break;
    for (const reader of due) {
      attempted.add(reader.id);
      try {
        await deliver(reader);
      } catch (error) {
        console.error(`Daily delivery failed for reader ${reader.id}`, error);
      }
    }
    if (batch.length < DELIVERY_BATCH) break;
  }
}

// A reader is due once the clock in their own zone has passed their delivery
// hour and they have not already been sent that zone's current date. SQLite
// knows nothing about time zones, so the query pre-filters on the widest date
// in play anywhere (UTC+14) and this makes the exact call per reader.
const deliveryDate = (
  reader: { time_zone: string; delivery_hour: number },
  lastSentOn: string | null,
  scheduledTime: number,
): string | null => {
  const timeZone = reader.time_zone || DEFAULT_TIME_ZONE;
  if (localHour(timeZone, scheduledTime) < reader.delivery_hour) return null;
  const today = localDate(timeZone, scheduledTime);
  return lastSentOn && lastSentOn >= today ? null : today;
};

async function sendDailyReadings(env: RequestEnv, scheduledTime: number): Promise<void> {
  await pruneDeliveryClaims(env.DB);
  if (!env.EMAIL) {
    console.log("Daily delivery skipped: EMAIL is not configured.");
    return;
  }
  // Every hour from a reader's delivery hour onward retries them, so one failed
  // invocation no longer skips their whole day.
  const horizon = localDate(MAX_AHEAD_ZONE, scheduledTime);
  const appUrl = env.APP_URL && !env.APP_URL.includes("localhost")
    ? env.APP_URL.replace(/\/$/, "")
    : null;

  if (env.EMAIL_FROM && appUrl) {
    await forEachDueReader<EmailReader>(env.DB, `
      SELECT id, email, font_preference, translation_preference, email_content_preference,
             time_zone, delivery_hour, last_emailed_on FROM readers
      WHERE email IS NOT NULL AND emails_enabled = 1
        AND active_plan_id IS NOT NULL
        AND (last_emailed_on IS NULL OR last_emailed_on < ?)
      ORDER BY last_emailed_on LIMIT ${DELIVERY_BATCH}`, horizon, async (reader) => {
      const today = deliveryDate(reader, reader.last_emailed_on, scheduledTime);
      if (!today) return;
      const delivery = await deliveryReadingsForReader(env.DB, reader.id, today, reader.translation_preference);
      if (!delivery) return;
      if (!await claimDailyDelivery(env.DB, "email", reader.id, today, reader.id, delivery)) return;
      const content = readingEmail({
        dateLabel: dateLabel(today),
        ...delivery,
        appUrl: `${appUrl}/r/${reader.id}`,
        fontPreference: reader.font_preference,
        translation: TRANSLATIONS[reader.translation_preference],
        contentPreference: reader.email_content_preference,
      });
      if (!await beginDailyDeliveryAttempt(env.DB, "email", reader.id, today, reader.id, delivery)) return;
      try {
        await env.EMAIL!.send({ to: reader.email, from: readerSender(env.EMAIL_FROM!), ...content });
        await finishDeliveryClaim(env.DB, "email", reader.id, today, "sent");
      } catch (error) {
        await finishDeliveryClaim(env.DB, "email", reader.id, today, "failed");
        throw error;
      }
    });

    // Exhaustion is observed on the first due day after the final reading.
    // Claim before sending: a Worker retry may omit a note after an upstream
    // failure, but it can never send the completion message twice.
    await forEachDueReader<CompletionReader>(env.DB, `
      SELECT r.id || ':' || rp.plan_id AS id, r.id AS reader_id, r.email,
             r.font_preference, r.translation_preference, r.email_content_preference,
             r.time_zone, r.delivery_hour, r.last_emailed_on, rp.plan_id, r.plan_revision
      FROM reader_plans rp JOIN readers r ON r.id = rp.reader_id
      WHERE rp.status = 'finished' AND rp.completion_notified_on IS NULL
        AND rp.completed_on <= ?
        AND r.active_plan_id IS NULL
        AND r.email IS NOT NULL AND r.emails_enabled = 1
      ORDER BY rp.completed_on LIMIT ${DELIVERY_BATCH}`, horizon, async (reader) => {
      const today = deliveryDate(reader, null, scheduledTime);
      if (!today) return;
      const plan = planById(reader.plan_id);
      if (!plan) return;
      if (!await claimCompletion(env.DB, reader, today)) return;
      const destinationId = `${reader.reader_id}:${reader.plan_id}`;
      const content = completionEmail(plan.name, `${appUrl}/r/${reader.reader_id}`);
      if (!await beginCompletionAttempt(env.DB, reader, today)) return;
      try {
        await env.EMAIL!.send({ to: reader.email, from: readerSender(env.EMAIL_FROM!), ...content });
        await finishDeliveryClaim(env.DB, "completion", destinationId, today, "sent");
      } catch (error) {
        await finishDeliveryClaim(env.DB, "completion", destinationId, today, "failed");
        throw error;
      }
    });
  } else {
    console.log("Daily reading email skipped: EMAIL_FROM or a non-localhost APP_URL is not configured.");
  }

  if (!kindleSender(env)) {
    console.log("Daily Kindle delivery skipped: KINDLE_EMAIL_FROM or EMAIL_FROM is not configured.");
    return;
  }
  // Several destinations for one reader share the same document. Keep its D1
  // chapter reads and HTML generation to once per reader/day in this run.
  const kindleContents = new Map<string, Promise<ReturnType<typeof kindleDocument>>>();
  await forEachDueReader<KindleTarget>(env.DB, `
    SELECT r.id || ':' || ka.email AS id, r.id AS reader_id, ka.email AS kindle_email,
           r.translation_preference, r.time_zone, r.delivery_hour, ka.last_kindle_emailed_on
    FROM kindle_addresses ka JOIN readers r ON r.id = ka.reader_id
    WHERE r.kindle_enabled = 1 AND r.kindle_sender_confirmed = 1
      AND r.active_plan_id IS NOT NULL
      AND (ka.last_kindle_emailed_on IS NULL OR ka.last_kindle_emailed_on < ?)
    ORDER BY ka.last_kindle_emailed_on LIMIT ${DELIVERY_BATCH}`, horizon, async (target) => {
    const today = deliveryDate(target, target.last_kindle_emailed_on, scheduledTime);
    if (!today) return;
    const delivery = await deliveryReadingsForReader(env.DB, target.reader_id, today, target.translation_preference);
    if (!delivery) return;
    if (!await claimDailyDelivery(
      env.DB, "kindle", target.id, today, target.reader_id, delivery,
    )) return;
    const contentKey = `${target.reader_id}:${today}:${target.translation_preference}`;
    let content = kindleContents.get(contentKey);
    if (!content) {
      content = Promise.resolve(kindleDocument({
          date: today,
          dateLabel: dateLabel(today),
          ...delivery,
          translation: TRANSLATIONS[target.translation_preference],
        }));
      kindleContents.set(contentKey, content);
    }
    if (!await beginDailyDeliveryAttempt(
      env.DB, "kindle", target.id, today, target.reader_id, delivery, target.kindle_email,
    )) return;
    try {
      await sendKindleDocument(env, target.kindle_email, await content);
      await finishDeliveryClaim(env.DB, "kindle", target.id, today, "sent");
    } catch (error) {
      await finishDeliveryClaim(env.DB, "kindle", target.id, today, "failed");
      throw error;
    }
  });
}

// The body names every chapter. A collapsed lock-screen line ellipsizes on its
// own; the expanded notification shows the whole day's reading at a glance.
const pushBody = (references: string[]): string => references.join(", ");

// Push rides the same schedule as the email — the reader's own delivery hour in
// their own zone, once per local day — but is tracked per subscription, so a
// phone that has been thrown away cannot hold up a laptop. Nothing here needs
// an email address: any reader with a cookie can have notifications.
async function sendDailyPushes(env: RequestEnv, scheduledTime: number): Promise<void> {
  await pruneDeliveryClaims(env.DB);
  const keys = vapidKeys(env);
  if (!keys) {
    console.log("Daily push skipped: VAPID_PUBLIC_KEY or VAPID_PRIVATE_KEY is not configured.");
    return;
  }
  const subject = `mailto:${env.EMAIL_FROM ?? "from@readthebible.nyc"}`;
  const horizon = localDate(MAX_AHEAD_ZONE, scheduledTime);

  await forEachDueReader<PushTarget>(env.DB, `
    SELECT push_subscriptions.id, push_subscriptions.reader_id, push_subscriptions.endpoint,
           push_subscriptions.p256dh, push_subscriptions.auth, push_subscriptions.last_pushed_on,
           readers.time_zone, readers.delivery_hour
    FROM push_subscriptions JOIN readers ON readers.id = push_subscriptions.reader_id
    WHERE readers.active_plan_id IS NOT NULL
      AND (push_subscriptions.last_pushed_on IS NULL OR push_subscriptions.last_pushed_on < ?)
    ORDER BY push_subscriptions.last_pushed_on LIMIT ${DELIVERY_BATCH}`, horizon, async (target) => {
    const today = deliveryDate(target, target.last_pushed_on, scheduledTime);
    if (!today) return;
    // Only the references are needed, so the verse text is never fetched.
    const context = await deliveryContext(env.DB, target.reader_id, today);
    if (!context) return;
    if (!await claimDailyDelivery(env.DB, "push", target.id, today, target.reader_id, context)) return;
    const selections = context.selections;
    let result: Awaited<ReturnType<typeof sendPush>>;
    if (!await beginDailyDeliveryAttempt(
      env.DB, "push", target.id, today, target.reader_id, context,
    )) return;
    try {
      result = await sendPush(target, {
        title: `${context.planName} is ready`,
        body: pushBody(selections.map((selection) => selection.reference)),
        url: "/",
        tag: "daily-reading",
      }, keys, subject);
    } catch (error) {
      await finishDeliveryClaim(env.DB, "push", target.id, today, "failed");
      throw error;
    }

    if (!result.ok) {
      // The push service is the authority on whether a subscription still
      // exists; when it says no, stop carrying the row. Other refusals finish
      // this day's claim as failed: retrying an ambiguous provider outcome
      // could produce the duplicate notification the claim exists to prevent.
      if (result.gone) {
        await env.DB.prepare("DELETE FROM push_subscriptions WHERE id = ?").bind(target.id).run();
        await finishDeliveryClaim(env.DB, "push", target.id, today, "failed");
        return;
      }
      await finishDeliveryClaim(env.DB, "push", target.id, today, "failed");
      throw new Error(`Push refused with ${result.status}: ${result.detail}`);
    }
    await finishDeliveryClaim(env.DB, "push", target.id, today, "sent");
  });
}

async function restoreProfile(request: Request, env: RequestEnv, id: string): Promise<Response> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) {
    return new Response("Profile link not found.", {
      status: 404,
      headers: { "cache-control": "private, no-store" },
    });
  }
  const profile = await env.DB.prepare(
    "SELECT id FROM readers WHERE id = ?",
  ).bind(id).first<{ id: string }>();
  if (!profile) {
    return new Response("Profile link not found.", {
      status: 404,
      headers: { "cache-control": "private, no-store" },
    });
  }
  // The daily email links here to restore the cookie, and sometimes it means
  // a particular page — "change this in Preferences". Only the app's own
  // routes are honoured, so the link can't be turned into an open redirect.
  const wanted = new URL(request.url).searchParams.get("to");
  const to = wanted && ["/", "/about", "/preferences"].includes(wanted) ? wanted : "/";
  // The UUID is HttpOnly, so use a tiny network-only bridge to rotate the
  // non-secret device cache scope before any destination page can run. This
  // also covers links whose destination is About or Preferences, not just /.
  const page = `<!doctype html>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Restoring your reading</title>
<p style="font-family:sans-serif;margin:3em 1em">Restoring your reading…</p>
<script>
(async () => {
  // Remove the old generation before announcing the new one. Another open
  // tab reloads on that storage event and may immediately write fresh data;
  // a later whole-cache delete would race with and erase that snapshot.
  try { await Promise.all([
    caches.delete("reading-data-v1"),
    caches.delete("reading-data-v2"),
  ]); } catch {}
  try {
    localStorage.setItem("read-the-bible-cache-scope", crypto.randomUUID());
    localStorage.removeItem("read-the-bible-time-zone");
  } catch {}
  location.replace(${JSON.stringify(to)});
})();
</script>`;
  return new Response(page, {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "private, no-store",
      // The URL of this page is the reader's token. Worker responses do not
      // get public/_headers, so the page that follows must not see it as a
      // referrer — analytics would otherwise carry it off the device.
      "referrer-policy": "no-referrer",
      "set-cookie": cookieHeader(id, request),
    },
  });
}

// Start over as a brand-new reader on this device. The reader cookie is
// HttpOnly, so only the server can expire it; Clear-Site-Data wipes storage,
// caches, and the service worker where the browser honors it, and the page's
// own script does the same by hand for the ones that don't. The reader's row
// in the database is untouched — a profile link can always bring it back.
function resetDevice(request: Request): Response {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  const page = `<!doctype html>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Starting over</title>
<p style="font-family:sans-serif;margin:3em 1em">Starting over as a new reader…</p>
<script>
(async () => {
  const status = document.querySelector("p");
  try { localStorage.clear(); sessionStorage.clear(); } catch {}
  try { for (const key of await caches.keys()) await caches.delete(key); } catch {}
  try {
    try { const channel = new BroadcastChannel("read-the-bible-offline-database"); channel.postMessage("close"); channel.close(); } catch {}
    await new Promise((resolve, reject) => {
      const deletion = indexedDB.deleteDatabase("read-the-bible-offline");
      let blockedTimer;
      deletion.onsuccess = () => { clearTimeout(blockedTimer); resolve(); };
      deletion.onerror = () => { clearTimeout(blockedTimer); reject(deletion.error); };
      deletion.onblocked = () => {
        status.textContent = "Close Read the Bible in other windows to finish starting over.";
        blockedTimer = setTimeout(() => reject(new Error("Device storage is still open")), 4000);
      };
    });
  } catch { return; }
  try {
    const registrations = await navigator.serviceWorker.getRegistrations();
    await Promise.all(registrations.map((registration) => registration.unregister()));
  } catch {}
  location.replace("/");
})();
</script>`;
  const headers = new Headers({
    "content-type": "text/html; charset=utf-8",
    "cache-control": "private, no-store",
    // Expire identity cookies synchronously below. Asking Clear-Site-Data to
    // clear cookies as well can finish after a reader immediately follows a
    // /r profile link and erase the newly restored identity.
    "clear-site-data": '"cache", "storage"',
  });
  headers.append("set-cookie", `${READER_COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax${secure}`);
  headers.append("set-cookie", clearD1BookmarkCookie(request));
  return new Response(page, { headers });
}

// ---------------------------------------------------------------------------
// Debug tools — preview and local dev only. Every handler answers 404 unless
// DEBUG_TOOLS is "1", so on production these paths are indistinguishable from
// any other unknown route. The menu that drives them is src/client/debug.ts.
// ---------------------------------------------------------------------------

async function debugInfo(env: RequestEnv): Promise<Response> {
  const count = (query: string) => env.DB.prepare(query);
  const [readers, subscriptions, emails, kindles] = await env.DB.batch([
    count("SELECT COUNT(*) AS n FROM readers"),
    count("SELECT COUNT(*) AS n FROM push_subscriptions"),
    count("SELECT COUNT(*) AS n FROM readers WHERE emails_enabled = 1 AND email IS NOT NULL"),
    count(`SELECT COUNT(*) AS n FROM kindle_addresses ka JOIN readers r ON r.id = ka.reader_id
           WHERE r.kindle_enabled = 1`),
  ]);
  const first = (result: D1Result) => (result.results[0] as { n: number }).n;
  return json({
    readers: first(readers),
    subscriptions: first(subscriptions),
    emails: first(emails),
    kindles: first(kindles),
    audioCorpus: audioCorpusStatus(env.BSB_AUDIO_R2_PREFIX),
    date: localDate(),
    hour: localHour(DEFAULT_TIME_ZONE, Date.now()),
  });
}

// Use the same revision-guarded active-plan adjustment as the profile API so
// preview debugging exercises the new authoritative state instead of only the
// legacy Horner rollback table. Presses stack.
async function debugAdvanceDay(request: Request, env: RequestEnv): Promise<Response> {
  const reader = readerId(request);
  let state: ReaderState;
  try {
    state = await readerState(env.DB, reader.id);
  } catch (error) {
    return planErrorResponse(error);
  }
  if (!state.active) return planError("no_active_plan", "Choose a reading plan before advancing the day.", 409);
  const adjusted = new Request(request.url, {
    method: "PUT",
    headers: request.headers,
    body: JSON.stringify({
      days: 1,
      planId: state.active.plan.id,
      revision: state.profile.plan_revision,
    }),
  });
  return adjustProgress(adjusted, env);
}

// Clears the per-day idempotency markers so a delivery can be rehearsed again
// without waiting for tomorrow.
async function debugResetDeliveries(env: RequestEnv): Promise<Response> {
  await env.DB.batch([
    env.DB.prepare(
      `DELETE FROM delivery_claims WHERE surface IN ('email', 'kindle', 'push')
       AND NOT (status IN ('reserved', 'attempted') AND lease_expires_at > CURRENT_TIMESTAMP)`,
    ),
    env.DB.prepare(
      `UPDATE readers SET last_emailed_on = NULL, last_kindle_emailed_on = NULL
       WHERE NOT EXISTS (
         SELECT 1 FROM delivery_claims dc WHERE dc.reader_id = readers.id
           AND dc.status IN ('reserved', 'attempted') AND dc.lease_expires_at > CURRENT_TIMESTAMP
       )`,
    ),
    env.DB.prepare(
      `UPDATE kindle_addresses SET last_kindle_emailed_on = NULL
       WHERE NOT EXISTS (
         SELECT 1 FROM delivery_claims dc WHERE dc.surface = 'kindle'
           AND dc.destination_id = kindle_addresses.reader_id || ':' || kindle_addresses.email
           AND dc.status IN ('reserved', 'attempted') AND dc.lease_expires_at > CURRENT_TIMESTAMP
       )`,
    ),
    env.DB.prepare(
      `UPDATE push_subscriptions SET last_pushed_on = NULL
       WHERE NOT EXISTS (
         SELECT 1 FROM delivery_claims dc WHERE dc.surface = 'push'
           AND dc.destination_id = push_subscriptions.id
           AND dc.status IN ('reserved', 'attempted') AND dc.lease_expires_at > CURRENT_TIMESTAMP
       )`,
    ),
  ]);
  return json({ ok: true });
}

// Preview has no cron, so the hourly routine runs from a button instead. Same
// code path as scheduled(): email and Kindle skip without an EMAIL binding,
// push goes out to whatever subscriptions are due.
async function debugRunDelivery(env: RequestEnv): Promise<Response> {
  const errors: string[] = [];
  for (const [surface, deliver] of [
    ["email and Kindle", sendDailyReadings],
    ["push", sendDailyPushes],
  ] as const) {
    try {
      await deliver(env, Date.now());
    } catch (error) {
      console.error(`Debug ${surface} delivery failed`, error);
      errors.push(surface);
    }
  }
  if (errors.length) return json({ ok: false, error: `Delivery failed for ${errors.join(" and ")}.` }, { status: 500 });
  return json({ ok: true });
}

async function debugWipeReaders(env: RequestEnv): Promise<Response> {
  const [subscriptions, , readers] = await env.DB.batch([
    env.DB.prepare("DELETE FROM push_subscriptions"),
    env.DB.prepare("DELETE FROM progress"),
    env.DB.prepare("DELETE FROM readers"),
  ]);
  return json({ ok: true, readers: readers.meta.changes, subscriptions: subscriptions.meta.changes });
}

async function handleDebug(request: Request, env: RequestEnv, pathname: string): Promise<Response> {
  if (env.DEBUG_TOOLS !== "1") return json({ error: "Not found" }, { status: 404 });
  if (request.method === "GET" && pathname === "/api/debug/info") return debugInfo(env);
  if (request.method !== "POST") return json({ error: "Not found" }, { status: 404 });
  if (!sameOrigin(request)) return json({ error: "Cross-origin request rejected" }, { status: 403 });
  if (pathname === "/api/debug/advance-day") return debugAdvanceDay(request, env);
  if (pathname === "/api/debug/reset-deliveries") return debugResetDeliveries(env);
  if (pathname === "/api/debug/run-delivery") return debugRunDelivery(env);
  if (pathname === "/api/debug/wipe-readers") return debugWipeReaders(env);
  return json({ error: "Not found" }, { status: 404 });
}

const requestEnv = (env: Env, DB: D1Executor): RequestEnv => ({
  DB,
  AUDIO: env.AUDIO,
  TEXTS: env.TEXTS,
  ASSETS: env.ASSETS,
  EMAIL: env.EMAIL,
  EMAIL_FROM: env.EMAIL_FROM,
  KINDLE_EMAIL_FROM: env.KINDLE_EMAIL_FROM,
  APP_URL: env.APP_URL,
  BSB_AUDIO_R2_PREFIX: env.BSB_AUDIO_R2_PREFIX,
  VAPID_PUBLIC_KEY: env.VAPID_PUBLIC_KEY,
  VAPID_PRIVATE_KEY: env.VAPID_PRIVATE_KEY,
  DEBUG_TOOLS: env.DEBUG_TOOLS,
  READING_RUM: env.READING_RUM,
  RUM_ENV: env.RUM_ENV,
  POSTHOG_KEY: env.POSTHOG_KEY,
  POSTHOG_HOST: env.POSTHOG_HOST,
});

export default {
  async fetch(request, env, _context): Promise<Response> {
    const url = new URL(request.url);
    const session = (
      start: D1SessionStart,
      handle: (request: Request, env: RequestEnv) => Promise<Response>,
    ): Promise<Response> => withD1Session(request, env.DB, start, (database) =>
      handle(request, requestEnv(env, database)));

    if ((request.method === "GET" || request.method === "HEAD") && url.pathname.startsWith("/_astro/")) {
      return serveHashedAsset(request, env.ASSETS);
    }
    if ((request.method === "GET" || request.method === "HEAD") && url.pathname.startsWith("/offline/corpora/")) {
      return serveHashedAsset(request, corpusObjects(env.TEXTS));
    }
    if ((request.method === "GET" || request.method === "HEAD") && (
      url.pathname === "/.well-known/apple-app-site-association" ||
      url.pathname === "/apple-app-site-association"
    )) {
      return serveAppleAssociation(request, env.ASSETS);
    }
    if (isAnalyticsProxyPath(url.pathname)) return proxyAnalytics(request, env);
    if (request.method === "GET" && url.pathname === "/health") return json({ name: "read-the-bible", status: "ok" });
    if (url.pathname.startsWith("/api/debug/")) {
      return session(request.method === "GET" ? "replica-ok" : "primary", (request, env) =>
        handleDebug(request, env, url.pathname));
    }
    if (request.method === "GET" && url.pathname === "/reset") return resetDevice(request);
    if (request.method === "GET" && url.pathname === "/api/bootstrap") return session("replica-ok", getBootstrap);
    if (request.method === "GET" && url.pathname === "/api/readings") return session("replica-ok", getReadings);
    if (request.method === "POST" && url.pathname === "/api/telemetry/reading-ready") {
      return recordReadingReady(request, env);
    }
    if ((request.method === "GET" || request.method === "HEAD") && url.pathname.startsWith("/api/audio/")) {
      return serveAudio(request, env.AUDIO, env.BSB_AUDIO_R2_PREFIX);
    }
    if (request.method === "GET" && url.pathname === "/api/profile") return session("replica-ok", getProfile);
    if (request.method === "GET" && url.pathname === "/api/push/key") return getPushKey(env);
    if (request.method === "GET" && url.pathname === "/email-preview") return session("replica-ok", emailPreview);
    if (request.method === "GET" && url.pathname === "/kindle-preview") return session("replica-ok", kindlePreview);
    if (request.method === "GET" && url.pathname.startsWith("/r/")) {
      return session("primary", (request, env) => restoreProfile(request, env, url.pathname.slice(3)));
    }

    if (request.method === "POST" && url.pathname === "/api/profile") {
      if (!sameOrigin(request)) return json({ error: "Cross-origin request rejected" }, { status: 403 });
      return session("primary", saveProfile);
    }
    if (request.method === "PUT" && url.pathname === "/api/profile/positions") {
      if (!sameOrigin(request)) return json({ error: "Cross-origin request rejected" }, { status: 403 });
      return session("primary", savePositions);
    }
    if (request.method === "PUT" && url.pathname === "/api/profile/progress") {
      if (!sameOrigin(request)) return json({ error: "Cross-origin request rejected" }, { status: 403 });
      return session("primary", adjustProgress);
    }
    if (request.method === "PUT" && url.pathname === "/api/profile/checklist") {
      if (!sameOrigin(request)) return planError("cross_origin", "Cross-origin request rejected", 403);
      return session("primary", saveChecklistPacing);
    }
    if (request.method === "PUT" && url.pathname === "/api/profile/checklist/check") {
      if (!sameOrigin(request)) return planError("cross_origin", "Cross-origin request rejected", 403);
      return session("primary", saveChecklistCheck);
    }
    if (request.method === "PUT" && url.pathname === "/api/profile/checklist/advance") {
      if (!sameOrigin(request)) return planError("cross_origin", "Cross-origin request rejected", 403);
      return session("primary", advanceChecklist);
    }
    if (request.method === "PUT" && url.pathname === "/api/profile/plan/restart") {
      if (!sameOrigin(request)) return planError("cross_origin", "Cross-origin request rejected", 403);
      return session("primary", restartPlan);
    }
    if (request.method === "PUT" && url.pathname === "/api/profile/plan/finish") {
      if (!sameOrigin(request)) return planError("cross_origin", "Cross-origin request rejected", 403);
      return session("primary", finishPlan);
    }
    if (request.method === "PUT" && url.pathname === "/api/profile/plan") {
      if (!sameOrigin(request)) return planError("cross_origin", "Cross-origin request rejected", 403);
      return session("primary", switchPlan);
    }

    if (request.method === "PUT" && url.pathname === "/api/profile/preferences") {
      if (!sameOrigin(request)) return json({ error: "Cross-origin request rejected" }, { status: 403 });
      return session("primary", savePreferences);
    }
    if (request.method === "PUT" && url.pathname === "/api/profile/schedule") {
      if (!sameOrigin(request)) return json({ error: "Cross-origin request rejected" }, { status: 403 });
      return session("primary", saveSchedule);
    }
    if (request.method === "PUT" && url.pathname === "/api/profile/email") {
      if (!sameOrigin(request)) return json({ error: "Cross-origin request rejected" }, { status: 403 });
      return session("primary", saveEmailSettings);
    }
    if (request.method === "PUT" && url.pathname === "/api/profile/kindle") {
      if (!sameOrigin(request)) return json({ error: "Cross-origin request rejected" }, { status: 403 });
      return session("primary", saveKindleSettings);
    }
    if (request.method === "POST" && url.pathname === "/api/profile/kindle/test") {
      if (!sameOrigin(request)) return json({ error: "Cross-origin request rejected" }, { status: 403 });
      return session("primary", sendKindleTest);
    }
    if (request.method === "POST" && url.pathname === "/api/onboarding") {
      if (!sameOrigin(request)) return json({ error: "Cross-origin request rejected" }, { status: 403 });
      return session("primary", saveOnboarding);
    }
    if (request.method === "POST" && url.pathname === "/api/push/subscribe") {
      if (!sameOrigin(request)) return json({ error: "Cross-origin request rejected" }, { status: 403 });
      return session("primary", subscribePush);
    }
    if (request.method === "POST" && url.pathname === "/api/push/unsubscribe") {
      if (!sameOrigin(request)) return json({ error: "Cross-origin request rejected" }, { status: 403 });
      return session("primary", unsubscribePush);
    }
    if (request.method === "POST" && url.pathname === "/api/push/test") {
      if (!sameOrigin(request)) return json({ error: "Cross-origin request rejected" }, { status: 403 });
      return session("primary", sendPushTest);
    }

    return env.ASSETS.fetch(request);
  },
  async scheduled(controller, env): Promise<void> {
    // Mail and push are separate surfaces reaching the same readers. Neither
    // one failing outright is a reason for the other not to run.
    for (const [surface, deliver] of [
      ["email and Kindle", sendDailyReadings],
      ["push", sendDailyPushes],
    ] as const) {
      try {
        await deliver(env, controller.scheduledTime);
      } catch (error) {
        console.error(`Daily ${surface} delivery failed`, error);
      }
    }
  },
} satisfies ExportedHandler<Env>;
