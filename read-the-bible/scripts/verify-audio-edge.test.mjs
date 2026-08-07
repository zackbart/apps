import assert from "node:assert/strict";
import test from "node:test";
import { readResponseBody } from "./verify-audio-edge-lib.mjs";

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
