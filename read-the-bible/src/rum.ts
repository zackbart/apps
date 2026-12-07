export interface RumEnv {
  READING_RUM?: AnalyticsEngineDataset;
  RUM_ENV?: string;
}

type ReadingReadyPayload = {
  durationMs: number;
  source: "device" | "network";
  temperature: "cold" | "warm";
  swControlled: boolean;
  appBuild: string;
  effectiveType?: "slow-2g" | "2g" | "3g" | "4g";
  saveData?: boolean;
};

const ENVIRONMENTS = new Set(["preview", "production"]);
const SOURCES = new Set(["device", "network"]);
const TEMPERATURES = new Set(["cold", "warm"]);
const EFFECTIVE_TYPES = new Set(["slow-2g", "2g", "3g", "4g"]);
const BUILD_PATTERN = /^[0-9a-f]{16}$/;
const MAX_BODY_SIZE = 1_024;

const empty = (): Response => new Response(null, {
  status: 204,
  headers: { "cache-control": "private, no-store" },
});

const validPayload = (value: unknown): value is ReadingReadyPayload => {
  const payload = value as Partial<ReadingReadyPayload> | null;
  return Boolean(
    payload
    && typeof payload.durationMs === "number"
    && Number.isFinite(payload.durationMs)
    && payload.durationMs >= 0
    && payload.durationMs <= 120_000
    && typeof payload.source === "string"
    && SOURCES.has(payload.source)
    && typeof payload.temperature === "string"
    && TEMPERATURES.has(payload.temperature)
    && typeof payload.swControlled === "boolean"
    && typeof payload.appBuild === "string"
    && payload.appBuild.length <= 96
    && BUILD_PATTERN.test(payload.appBuild)
    && (payload.effectiveType === undefined || EFFECTIVE_TYPES.has(payload.effectiveType))
    && (payload.saveData === undefined || typeof payload.saveData === "boolean"),
  );
};

export async function recordReadingReady(request: Request, env: RumEnv): Promise<Response> {
  const environment = env.RUM_ENV;
  if (!env.READING_RUM || !environment || !ENVIRONMENTS.has(environment)) return empty();
  if (request.headers.get("origin") !== new URL(request.url).origin) return empty();

  const declared = request.headers.get("content-length");
  if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > MAX_BODY_SIZE)) return empty();

  let payload: unknown;
  try {
    if (!request.body) return empty();
    const reader = request.body.getReader();
    const decoder = new TextDecoder();
    let bytes = 0;
    let body = "";
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_BODY_SIZE) {
        await reader.cancel();
        return empty();
      }
      body += decoder.decode(value, { stream: true });
    }
    body += decoder.decode();
    payload = JSON.parse(body);
  } catch {
    return empty();
  }
  if (!validPayload(payload)) return empty();

  const swState = payload.swControlled ? "controlled" : "uncontrolled";
  try {
    env.READING_RUM.writeDataPoint({
      // This low-cardinality cohort is the only index. It contains no reader
      // identifier and keeps adaptive sampling aligned with the main query.
      indexes: [`${environment}:${payload.source}:${swState}`],
      blobs: [
        payload.source,
        payload.temperature,
        swState,
        payload.appBuild,
        payload.effectiveType ?? "unavailable",
        payload.saveData === undefined ? "unavailable" : payload.saveData ? "on" : "off",
        environment,
      ],
      doubles: [Math.round(payload.durationMs * 10) / 10],
    });
  } catch {
    // Analytics Engine is intentionally outside the reading's failure domain.
  }
  return empty();
}
