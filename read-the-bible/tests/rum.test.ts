import { beforeEach, describe, expect, it, vi } from "vitest";
import { recordReadingReady, type RumEnv } from "../src/rum";

const tabStorage = new Map<string, string>();

const installBrowserGlobals = (options: {
  beacon?: (url: string | URL, data?: BodyInit | null) => boolean;
  controlled?: boolean;
  fetch?: typeof fetch;
} = {}): void => {
  vi.stubGlobal("sessionStorage", {
    getItem: (key: string) => tabStorage.get(key) ?? null,
    setItem: (key: string, value: string) => tabStorage.set(key, value),
  });
  vi.stubGlobal("navigator", {
    sendBeacon: options.beacon ?? (() => true),
    serviceWorker: { controller: options.controlled ? {} : null },
    connection: { effectiveType: "3g", saveData: true },
  });
  vi.stubGlobal("fetch", options.fetch ?? vi.fn(async () => new Response(null, { status: 204 })));
};

beforeEach(() => {
  tabStorage.clear();
  vi.resetModules();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("reading-ready browser telemetry", () => {
  it("queues one small, anonymous beacon per page load", async () => {
    const beacons: Array<{ url: string; data: Blob }> = [];
    installBrowserGlobals({
      beacon: (url, data) => {
        beacons.push({ url: String(url), data: data as Blob });
        return true;
      },
    });
    const { sendReadingReadyTelemetry } = await import("../src/client/rum");

    sendReadingReadyTelemetry("network", 321.25);
    sendReadingReadyTelemetry("device", 12);

    expect(beacons).toHaveLength(1);
    expect(beacons[0].url).toBe("/api/telemetry/reading-ready");
    const body = await beacons[0].data.text();
    expect(JSON.parse(body)).toMatchObject({
      durationMs: 321.25,
      source: "network",
      temperature: "cold",
      swControlled: false,
      effectiveType: "3g",
      saveData: true,
    });
    expect(body).not.toContain("reader@example.com");
    expect(body).not.toContain("12345678-1234-4123-8123-123456789abc");
    expect(body.length).toBeLessThan(512);
  });

  it("classifies a later page in the same tab as warm and reports SW control", async () => {
    installBrowserGlobals({ controlled: true });
    let client = await import("../src/client/rum");
    client.sendReadingReadyTelemetry("device", 40);

    vi.resetModules();
    let captured: Blob | undefined;
    installBrowserGlobals({
      controlled: true,
      beacon: (_url, data) => { captured = data as Blob; return true; },
    });
    client = await import("../src/client/rum");
    client.sendReadingReadyTelemetry("device", 22);

    expect(JSON.parse(await captured!.text())).toMatchObject({
      temperature: "warm",
      swControlled: true,
    });
  });

  it("falls back to a credential-free keepalive request and swallows rejection", async () => {
    const fetchMock = vi.fn(() => Promise.reject(new Error("offline")));
    installBrowserGlobals({ beacon: () => false, fetch: fetchMock as typeof fetch });
    const { sendReadingReadyTelemetry } = await import("../src/client/rum");

    expect(() => sendReadingReadyTelemetry("device", 18)).not.toThrow();
    await Promise.resolve();
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock.mock.calls[0][1]).toMatchObject({
      method: "POST",
      credentials: "omit",
      keepalive: true,
    });
  });
});

describe("reading-ready Worker endpoint", () => {
  const endpoint = "https://preview.readthebible.nyc/api/telemetry/reading-ready";
  const validBody = {
    durationMs: 123.456,
    source: "network",
    temperature: "cold",
    swControlled: false,
    appBuild: "reading-cache.Ab12_cd3.js",
    effectiveType: "4g",
    saveData: false,
  } as const;

  const request = (body: unknown, headers: Record<string, string> = {}): Request => new Request(endpoint, {
    method: "POST",
    headers: { origin: "https://preview.readthebible.nyc", ...headers },
    body: JSON.stringify(body),
  });

  it("writes only the fixed schema even when the request carries secrets and extra fields", async () => {
    const writeDataPoint = vi.fn();
    const uuid = "12345678-1234-4123-8123-123456789abc";
    const email = "reader@example.com";
    const incoming = request({ ...validBody, readerId: uuid, email }, {
      cookie: `read_the_bible_reader=${uuid}`,
    });

    const response = await recordReadingReady(incoming, {
      RUM_ENV: "preview",
      READING_RUM: { writeDataPoint },
    });

    expect(response.status).toBe(204);
    expect(writeDataPoint).toHaveBeenCalledWith({
      indexes: ["preview:network:uncontrolled"],
      blobs: ["network", "cold", "uncontrolled", "reading-cache.Ab12_cd3.js", "4g", "off", "preview"],
      doubles: [123.5],
    });
    const stored = JSON.stringify(writeDataPoint.mock.calls);
    expect(stored).not.toContain(uuid);
    expect(stored).not.toContain(email);
  });

  it.each([
    ["cross-origin", request(validBody, { origin: "https://example.com" })],
    ["invalid source", request({ ...validBody, source: "profile" })],
    ["identifier as build", request({ ...validBody, appBuild: "12345678-1234-4123-8123-123456789abc" })],
    ["oversized", request({ ...validBody, padding: "x".repeat(1_024) })],
  ])("silently drops %s input", async (_name, incoming) => {
    const writeDataPoint = vi.fn();
    const response = await recordReadingReady(incoming, {
      RUM_ENV: "preview",
      READING_RUM: { writeDataPoint },
    });
    expect(response.status).toBe(204);
    expect(writeDataPoint).not.toHaveBeenCalled();
  });

  it("keeps an Analytics Engine failure outside the reading failure domain", async () => {
    const env: RumEnv = {
      RUM_ENV: "production",
      READING_RUM: { writeDataPoint: () => { throw new Error("unavailable"); } },
    };
    await expect(recordReadingReady(request(validBody), env)).resolves.toMatchObject({ status: 204 });
  });
});
