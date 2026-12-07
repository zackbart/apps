import { describe, expect, it, vi } from "vitest";
import { analyticsConfig, analyticsIdFor, isAnalyticsProxyPath, proxyAnalytics } from "../src/analytics";

const READER = "74747474-7474-4747-8747-747474747474";
const ENV = { POSTHOG_KEY: "phc_test", RUM_ENV: "preview" };

describe("analytics identity", () => {
  it("derives a stable 32-hex id that does not contain the reader id", async () => {
    const first = await analyticsIdFor(READER);
    expect(first).toMatch(/^[0-9a-f]{32}$/);
    expect(await analyticsIdFor(READER)).toBe(first);
    expect(first).not.toContain(READER.slice(0, 8));
    expect(await analyticsIdFor("00000000-0000-4000-8000-000000000000")).not.toBe(first);
  });

  it("turns off when no key is configured", async () => {
    expect(await analyticsConfig({}, READER)).toEqual({
      id: await analyticsIdFor(READER), key: null, environment: "development",
    });
    expect(await analyticsConfig({ POSTHOG_KEY: "  " }, READER)).toMatchObject({ key: null });
    expect(await analyticsConfig(ENV, READER)).toMatchObject({ key: "phc_test", environment: "preview" });
  });
});

describe("analytics proxy", () => {
  const upstream = () => vi.fn(async (_target: string | URL | Request, _init?: RequestInit) =>
    new Response("ok", { status: 200, headers: { "set-cookie": "ph=1", "content-type": "text/plain" } }));

  it("matches only the proxy prefix", () => {
    expect(isAnalyticsProxyPath("/ph")).toBe(true);
    expect(isAnalyticsProxyPath("/ph/e/")).toBe(true);
    expect(isAnalyticsProxyPath("/photos")).toBe(false);
    expect(isAnalyticsProxyPath("/api/ph")).toBe(false);
  });

  it("forwards ingest requests without the reader cookie", async () => {
    const fetcher = upstream();
    const request = new Request("https://preview.readthebible.nyc/ph/e/?ip=1&_=1", {
      method: "POST",
      headers: {
        cookie: `read_the_bible_reader=${READER}`,
        origin: "https://preview.readthebible.nyc",
        "cf-connecting-ip": "203.0.113.9",
        "content-type": "application/json",
      },
      body: JSON.stringify({ event: "reading_opened" }),
    });
    const response = await proxyAnalytics(request, ENV, fetcher as unknown as typeof fetch);
    expect(response.status).toBe(200);
    expect(response.headers.get("set-cookie")).toBeNull();
    expect(await response.text()).toBe("ok");

    const [target, init] = fetcher.mock.calls[0]!;
    expect(target).toBe("https://us.i.posthog.com/e/?ip=1&_=1");
    const headers = init!.headers as Headers;
    expect(headers.get("cookie")).toBeNull();
    expect(headers.get("x-forwarded-for")).toBe("203.0.113.9");
    expect(headers.get("content-type")).toBe("application/json");
    expect(init!.method).toBe("POST");
    expect(new TextDecoder().decode(init!.body as ArrayBuffer)).toContain("reading_opened");
  });

  it("routes SDK assets to the assets host, honoring a regional ingest host", async () => {
    const fetcher = upstream();
    await proxyAnalytics(new Request("https://readthebible.nyc/ph/static/array.js"), ENV, fetcher as unknown as typeof fetch);
    expect(fetcher.mock.calls[0]![0]).toBe("https://us-assets.i.posthog.com/static/array.js");
    expect((fetcher.mock.calls[0]![1] as RequestInit).body).toBeNull();

    await proxyAnalytics(
      new Request("https://readthebible.nyc/ph/static/array.js"),
      { ...ENV, POSTHOG_HOST: "https://eu.i.posthog.com/" },
      fetcher as unknown as typeof fetch,
    );
    expect(fetcher.mock.calls[1]![0]).toBe("https://eu-assets.i.posthog.com/static/array.js");
  });

  it("refuses when analytics is off or the origin is foreign", async () => {
    const fetcher = upstream();
    const off = await proxyAnalytics(new Request("https://readthebible.nyc/ph/e/", { method: "POST", body: "{}" }), {}, fetcher as unknown as typeof fetch);
    expect(off.status).toBe(404);
    const foreign = await proxyAnalytics(
      new Request("https://readthebible.nyc/ph/e/", { method: "POST", body: "{}", headers: { origin: "https://evil.example" } }),
      ENV,
      fetcher as unknown as typeof fetch,
    );
    expect(foreign.status).toBe(403);
    expect(fetcher).not.toHaveBeenCalled();
  });
});
