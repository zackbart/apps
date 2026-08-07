#!/usr/bin/env node

import assert from "node:assert/strict";
import { AUDIO_ASSET_VERSION } from "../src/audio.ts";
import { readResponseBody, readerCookiesFromEnv } from "./verify-audio-edge-lib.mjs";

const EDITIONS = ["bsb", "csb", "esv", "nasb", "niv"];
const PERSONALIZED_PATHS = [
  "/api/bootstrap",
  "/api/readings",
  "/api/profile",
  "/email-preview",
  "/kindle-preview",
];
const baseUrl = process.argv[2]?.replace(/\/$/, "");

if (!baseUrl) {
  console.error("Usage: AUDIO_CACHE_IS_CLEAN=1 npm run verify:audio:edge -- https://preview.readthebible.nyc");
  process.exit(2);
}

const base = new URL(baseUrl);
if (base.hostname !== "preview.readthebible.nyc" && process.env.ALLOW_NON_PREVIEW !== "1") {
  console.error(`Refusing to probe ${base.hostname}. Set ALLOW_NON_PREVIEW=1 only for an intentional non-preview run.`);
  process.exit(2);
}
if (process.env.AUDIO_CACHE_IS_CLEAN !== "1") {
  console.error("Refusing to claim a cold result. Deploy a clean Worker version or perform an approved audio-tag purge, then set AUDIO_CACHE_IS_CLEAN=1.");
  process.exit(2);
}

let readerCookies;
try {
  // Validate identities before the first request. A malformed Cookie header
  // would otherwise make a personalized endpoint create a new reader.
  readerCookies = readerCookiesFromEnv(process.env);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(2);
}

const samples = [];
const settle = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

async function probe(name, url, init, expectedStatus, expectedCacheStatus) {
  const started = performance.now();
  const response = await fetch(url, { redirect: "manual", ...init });
  const headersAt = performance.now();
  const body = await readResponseBody(response);
  const finishedAt = performance.now();
  const sample = {
    name,
    status: response.status,
    cache: response.headers.get("cf-cache-status"),
    colo: response.headers.get("cf-ray")?.split("-").at(-1) ?? null,
    headersMs: Number((headersAt - started).toFixed(1)),
    firstBodyByteMs: body.firstBodyByteAt === null ? null : Number((body.firstBodyByteAt - started).toFixed(1)),
    completedMs: Number((finishedAt - started).toFixed(1)),
    bodyBytes: body.bodyBytes,
    contentRange: response.headers.get("content-range"),
    contentLength: response.headers.get("content-length"),
    etag: response.headers.get("etag"),
    cacheControl: response.headers.get("cache-control"),
  };
  samples.push(sample);

  assert.equal(response.status, expectedStatus, `${name}: unexpected status`);
  if (expectedStatus === 206) {
    const match = sample.contentRange?.match(/^bytes (\d+)-(\d+)\/(\d+)$/);
    assert(match, `${name}: invalid 206 range`);
    const expectedBytes = Number(match[2]) - Number(match[1]) + 1;
    assert.equal(Number(sample.contentLength), expectedBytes, `${name}: Content-Length disagrees with Content-Range`);
    assert.equal(sample.bodyBytes, expectedBytes, `${name}: partial body length mismatch`);
  }
  if (expectedStatus === 416) assert.match(sample.contentRange ?? "", /^bytes \*\/\d+$/, `${name}: invalid 416 range`);
  if ((expectedStatus === 304 || expectedStatus === 416 || init?.method === "HEAD")) {
    assert.equal(sample.bodyBytes, 0, `${name}: response must not carry a body`);
  } else if (sample.contentLength !== null) {
    assert.equal(sample.bodyBytes, Number(sample.contentLength), `${name}: body did not complete`);
  }
  if (expectedCacheStatus) {
    assert.equal(sample.cache, expectedCacheStatus, `${name}: expected Cf-Cache-Status ${expectedCacheStatus}`);
  }
  return sample;
}

async function probeUntilHit(name, url, init, expectedStatus, coldColo) {
  // Retain and fully consume every attempt. Alternating PoPs can create valid
  // additional misses, but the acceptance result must be a HIT in the exact
  // PoP where this script observed the cold request.
  for (let attempt = 1; attempt <= 12; attempt += 1) {
    const sample = await probe(`${name} (${attempt})`, url, init, expectedStatus, null);
    if (sample.cache === "HIT" && sample.colo === coldColo) return sample;
    assert(
      ["HIT", "MISS", "EXPIRED", "REVALIDATED"].includes(sample.cache),
      `${name}: unexpected Cf-Cache-Status ${sample.cache}`,
    );
    await settle(400);
  }
  assert.fail(`${name}: no edge HIT in cold PoP ${coldColo} after 12 attempts`);
}

function totalSize(contentRange) {
  const match = contentRange?.match(/\/(\d+)$/);
  assert(match, `Expected a total size in Content-Range, received ${contentRange}`);
  return Number(match[1]);
}

for (const edition of EDITIONS) {
  const url = `${baseUrl}/api/audio/${AUDIO_ASSET_VERSION}/${edition}/GEN/001.mp3`;
  const cold = await probe(
    `${edition}: cold bytes=0-1`,
    url,
    { headers: { range: "bytes=0-1" } },
    206,
    "MISS",
  );
  assert.equal(cold.contentLength, "2");
  assert.equal(cold.bodyBytes, 2);
  assert.notEqual(cold.firstBodyByteMs, null, `${edition}: cold response produced no body bytes`);
  assert(cold.colo, `${edition}: cold response did not identify a Cloudflare PoP`);
  assert.match(cold.cacheControl ?? "", /public/);
  assert.doesNotMatch(cold.cacheControl ?? "", /immutable/);
  assert(cold.etag, `${edition}: cold response did not include ETag`);
  await settle(600);

  const size = totalSize(cold.contentRange);
  const middle = Math.floor(size / 2);
  const validators = { "if-none-match": cold.etag };

  await probeUntilHit(`${edition}: repeated bytes=0-1`, url, { headers: { range: "bytes=0-1" } }, 206, cold.colo);
  await probeUntilHit(`${edition}: ordinary playback`, url, {}, 200, cold.colo);
  await probeUntilHit(`${edition}: overlapping range`, url, { headers: { range: "bytes=0-31" } }, 206, cold.colo);
  await probeUntilHit(`${edition}: overlapping range 2`, url, { headers: { range: "bytes=16-47" } }, 206, cold.colo);
  await probeUntilHit(`${edition}: suffix range`, url, { headers: { range: "bytes=-32" } }, 206, cold.colo);
  await probeUntilHit(`${edition}: open-ended range`, url, { headers: { range: "bytes=32-" } }, 206, cold.colo);
  await probeUntilHit(`${edition}: mid-file seek`, url, { headers: { range: `bytes=${middle}-${middle + 31}` } }, 206, cold.colo);
  await probeUntilHit(`${edition}: HEAD`, url, { method: "HEAD" }, 200, cold.colo);
  await probeUntilHit(`${edition}: conditional`, url, { headers: validators }, 304, cold.colo);
  await probeUntilHit(`${edition}: unsatisfiable`, url, { headers: { range: `bytes=${size + 1}-` } }, 416, cold.colo);
}

if (readerCookies.length) {
  for (const [readerIndex, readerCookie] of readerCookies.entries()) {
    for (const path of PERSONALIZED_PATHS) {
      for (let attempt = 1; attempt <= 2; attempt += 1) {
        const sample = await probe(`reader ${readerIndex + 1} ${path} (${attempt})`, `${baseUrl}${path}`, {
          headers: { cookie: readerCookie },
        }, 200, "BYPASS");
        assert.match(sample.cacheControl ?? "", /(?:private,\s*)?no-store/);
      }
    }
  }
} else {
  console.warn("READER_COOKIE was not provided; personalized observed-behavior probes were skipped.");
}
if (readerCookies.length === 1) {
  console.warn("READER_COOKIE_2 was not provided; repeated BYPASS was proven for one reader, but cross-reader isolation was not exercised.");
}

console.table(samples);
console.log(JSON.stringify({ baseUrl, samples }, null, 2));
