import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { readResponseBody, readerCookiesFromEnv } from "./verify-audio-edge-lib.mjs";

test("edge verification consumes every chunk without cancelling and records first-byte time", async () => {
  let cancelled = false;
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(Uint8Array.of(1, 2));
      controller.enqueue(Uint8Array.of(3, 4, 5));
      controller.close();
    },
    cancel() { cancelled = true; },
  });

  const consumed = await readResponseBody(new Response(stream), () => 123.4);
  assert.deepEqual(consumed, { bodyBytes: 5, firstBodyByteAt: 123.4 });
  assert.equal(cancelled, false);
});

test("edge verification handles bodyless protocol responses", async () => {
  assert.deepEqual(
    await readResponseBody(new Response(null, { status: 304 })),
    { bodyBytes: 0, firstBodyByteAt: null },
  );
});

test("edge verification accepts exact reader-cookie forms and distinct identities", () => {
  const first = "read_the_bible_reader=11111111-1111-4111-8111-111111111111";
  const second = "read_the_bible_reader=22222222-2222-4222-8222-222222222222";
  assert.deepEqual(readerCookiesFromEnv({ READER_COOKIE: first }), [first]);
  assert.deepEqual(readerCookiesFromEnv({ READER_COOKIE: first, READER_COOKIE_2: second }), [first, second]);
});

test("edge verification requires the primary reader before a second reader", () => {
  assert.throws(
    () => readerCookiesFromEnv({ READER_COOKIE_2: "read_the_bible_reader=22222222-2222-4222-8222-222222222222" }),
    /READER_COOKIE_2 requires READER_COOKIE/,
  );
});

test("edge verification rejects duplicate reader identities", () => {
  const lower = "read_the_bible_reader=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const upper = "read_the_bible_reader=AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA";
  assert.throws(
    () => readerCookiesFromEnv({ READER_COOKIE: lower, READER_COOKIE_2: upper }),
    /must contain distinct UUIDs/,
  );
});

test("edge verification rejects malformed cookies before they can be sent", () => {
  for (const malformed of [
    "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    "read_the_bible_reader=not-a-uuid",
    "read_the_bible_reader=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa; Path=/",
    "other=value; read_the_bible_reader=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  ]) {
    assert.throws(() => readerCookiesFromEnv({ READER_COOKIE: malformed }), /must exactly match/);
  }
});

test("edge verifier exits on a malformed cookie before its first network request", async () => {
  let requests = 0;
  const server = createServer((_request, response) => {
    requests += 1;
    response.writeHead(500).end();
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });

  try {
    const address = server.address();
    assert(address && typeof address === "object");
    const result = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [
        fileURLToPath(new URL("./verify-audio-edge.mjs", import.meta.url)),
        `http://127.0.0.1:${address.port}`,
      ], {
        env: {
          ...process.env,
          ALLOW_NON_PREVIEW: "1",
          AUDIO_CACHE_IS_CLEAN: "1",
          READER_COOKIE: "read_the_bible_reader=not-a-uuid",
        },
        stdio: ["ignore", "ignore", "pipe"],
      });
      let stderr = "";
      child.stderr.setEncoding("utf8");
      child.stderr.on("data", (chunk) => { stderr += chunk; });
      child.once("error", reject);
      child.once("exit", (code) => resolve({ code, stderr }));
    });

    assert.equal(result.code, 2);
    assert.match(result.stderr, /must exactly match read_the_bible_reader=<UUID>/);
    assert.equal(requests, 0);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});
