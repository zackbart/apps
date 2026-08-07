#!/usr/bin/env node

import assert from "node:assert/strict";

const EDITIONS = ["bsb", "csb", "esv", "nasb", "niv"];
const baseUrl = process.argv[2]?.replace(/\/$/, "");

if (!baseUrl) {
  console.error("Usage: npm run verify:audio:edge -- https://preview.readthebible.nyc");
  process.exit(2);
}

const base = new URL(baseUrl);
if (base.hostname !== "preview.readthebible.nyc" && process.env.ALLOW_NON_PREVIEW !== "1") {
  console.error(`Refusing to probe ${base.hostname}. Set ALLOW_NON_PREVIEW=1 only for an intentional non-preview run.`);
  process.exit(2);
}

const runId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const samples = [];
const settle = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

async function probe(name, url, init, expectedStatus, expectedCacheStatus) {
  const started = performance.now();
  const response = await fetch(url, { redirect: "manual", ...init });
  const ttfbMs = Number((performance.now() - started).toFixed(1));
  const sample = {
    name,
    status: response.status,
    cache: response.headers.get("cf-cache-status"),
    colo: response.headers.get("cf-ray")?.split("-").at(-1) ?? null,
    ttfbMs,
    contentRange: response.headers.get("content-range"),
    contentLength: response.headers.get("content-length"),
    etag: response.headers.get("etag"),
    cacheControl: response.headers.get("cache-control"),
  };
  samples.push(sample);
  await response.body?.cancel();

  assert.equal(response.status, expectedStatus, `${name}: unexpected status`);
  if (expectedStatus === 206) assert.match(sample.contentRange ?? "", /^bytes \d+-\d+\/\d+$/, `${name}: invalid 206 range`);
  if (expectedStatus === 416) assert.match(sample.contentRange ?? "", /^bytes \*\/\d+$/, `${name}: invalid 416 range`);
  if (expectedCacheStatus) {
    assert.equal(sample.cache, expectedCacheStatus, `${name}: expected Cf-Cache-Status ${expectedCacheStatus}`);
  }
  return sample;
}

async function probeUntilHit(name, url, init, expectedStatus) {
  // The same client can alternate between nearby Cloudflare PoPs. A request in
  // a new PoP is correctly another MISS, so retry and retain every sample until
  // one request lands in a PoP where this URL is warm.
  for (let attempt = 1; attempt <= 12; attempt += 1) {
    const sample = await probe(`${name} (${attempt})`, url, init, expectedStatus, null);
    if (sample.cache === "HIT") return sample;
    assert(
      ["MISS", "EXPIRED", "REVALIDATED"].includes(sample.cache),
      `${name}: unexpected Cf-Cache-Status ${sample.cache}`,
    );
    await settle(400);
  }
  assert.fail(`${name}: no edge HIT after 12 attempts`);
}

function totalSize(contentRange) {
  const match = contentRange?.match(/\/(\d+)$/);
  assert(match, `Expected a total size in Content-Range, received ${contentRange}`);
  return Number(match[1]);
}

for (const edition of EDITIONS) {
  // A unique query makes this cold at this PoP without changing the R2 key.
  const url = `${baseUrl}/api/audio/${edition}/GEN/001.mp3?edge-check=${runId}-${edition}`;
  const cold = await probe(
    `${edition}: cold bytes=0-1`,
    url,
    { headers: { range: "bytes=0-1" } },
    206,
    "MISS",
  );
  assert.match(cold.contentRange ?? "", /^bytes 0-1\/\d+$/);
  assert.equal(cold.contentLength, "2");
  assert.match(cold.cacheControl ?? "", /public/);
  assert.doesNotMatch(cold.cacheControl ?? "", /immutable/);
  assert(cold.etag, `${edition}: cold response did not include ETag`);
  await settle(600);

  const size = totalSize(cold.contentRange);
  const middle = Math.floor(size / 2);
  const validators = { "if-none-match": cold.etag };

  await probeUntilHit(`${edition}: repeated bytes=0-1`, url, { headers: { range: "bytes=0-1" } }, 206);
  await probeUntilHit(`${edition}: ordinary playback`, url, {}, 200);
  await probeUntilHit(`${edition}: overlapping range`, url, { headers: { range: "bytes=0-31" } }, 206);
  await probeUntilHit(`${edition}: overlapping range 2`, url, { headers: { range: "bytes=16-47" } }, 206);
  await probeUntilHit(`${edition}: suffix range`, url, { headers: { range: "bytes=-32" } }, 206);
  await probeUntilHit(`${edition}: open-ended range`, url, { headers: { range: "bytes=32-" } }, 206);
  await probeUntilHit(`${edition}: mid-file seek`, url, { headers: { range: `bytes=${middle}-${middle + 31}` } }, 206);
  await probeUntilHit(`${edition}: HEAD`, url, { method: "HEAD" }, 200);
  await probeUntilHit(`${edition}: conditional`, url, { headers: validators }, 304);
  await probeUntilHit(`${edition}: unsatisfiable`, url, { headers: { range: `bytes=${size + 1}-` } }, 416);
}

const readerCookie = process.env.READER_COOKIE;
if (readerCookie) {
  for (const path of ["/api/bootstrap", "/email-preview", "/kindle-preview"]) {
    const sample = await probe(`personalized ${path}`, `${baseUrl}${path}`, {
      headers: { cookie: readerCookie },
    }, 200, null);
    assert.match(sample.cacheControl ?? "", /(?:private,\s*)?no-store/);
    assert.notEqual(sample.cache, "HIT", `${path}: personalized response reached edge cache`);
  }
} else {
  console.warn("READER_COOKIE was not provided; personalized observed-behavior probes were skipped.");
}

console.table(samples);
console.log(JSON.stringify({ baseUrl, runId, samples }, null, 2));
