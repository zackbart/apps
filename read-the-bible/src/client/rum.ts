export type ReadingSource = "device" | "network";

const TELEMETRY_URL = "/api/telemetry/reading-ready";
const WARM_TAB_KEY = "read-the-bible-rum-warm";
const EFFECTIVE_TYPES = new Set(["slow-2g", "2g", "3g", "4g"]);

type NetworkInformation = {
  effectiveType?: string;
  saveData?: boolean;
};

let sentForPageLoad = false;

const appBuild = (): string => {
  try {
    return document.querySelector<HTMLMetaElement>('meta[name="read-the-bible-build"]')?.content ?? "unknown";
  } catch {
    return "unknown";
  }
};

const loadTemperature = (): "cold" | "warm" => {
  try {
    const warm = sessionStorage.getItem(WARM_TAB_KEY) === "1";
    sessionStorage.setItem(WARM_TAB_KEY, "1");
    return warm ? "warm" : "cold";
  } catch {
    // A browser that denies session storage cannot safely claim a warm load.
    return "cold";
  }
};

export const sendReadingReadyTelemetry = (source: ReadingSource, durationMs: number): void => {
  if (sentForPageLoad || !Number.isFinite(durationMs) || durationMs < 0) return;
  sentForPageLoad = true;

  const connection = (navigator as Navigator & { connection?: NetworkInformation }).connection;
  const effectiveType = connection?.effectiveType && EFFECTIVE_TYPES.has(connection.effectiveType)
    ? connection.effectiveType
    : undefined;
  const payload = JSON.stringify({
    durationMs: Math.min(durationMs, 120_000),
    source,
    temperature: loadTemperature(),
    swControlled: Boolean(navigator.serviceWorker?.controller),
    appBuild: appBuild(),
    ...(effectiveType ? { effectiveType } : {}),
    ...(typeof connection?.saveData === "boolean" ? { saveData: connection.saveData } : {}),
  });

  // Reading is already ready. Telemetry is best-effort and is never awaited.
  try {
    if (navigator.sendBeacon?.(TELEMETRY_URL, new Blob([payload], { type: "application/json" }))) return;
  } catch { /* fall through to the keepalive request */ }

  try {
    void fetch(TELEMETRY_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: payload,
      credentials: "omit",
      keepalive: true,
    }).catch(() => undefined);
  } catch {
    // Offline, shutdown, CSP, and browser API failures must stay invisible.
  }
};
