export async function readResponseBody(response, now = () => performance.now()) {
  if (!response.body) return { bodyBytes: 0, firstBodyByteAt: null };
  const reader = response.body.getReader();
  let bodyBytes = 0;
  let firstBodyByteAt = null;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (firstBodyByteAt === null && value.byteLength > 0) firstBodyByteAt = now();
    bodyBytes += value.byteLength;
  }
  return { bodyBytes, firstBodyByteAt };
}

const READER_COOKIE_PATTERN = /^read_the_bible_reader=([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

export function readerCookiesFromEnv(env) {
  const primary = env.READER_COOKIE;
  const secondary = env.READER_COOKIE_2;
  if (secondary && !primary) {
    throw new Error("READER_COOKIE_2 requires READER_COOKIE.");
  }

  const readers = [primary, secondary].filter(Boolean).map((cookie, index) => {
    const name = index === 0 ? "READER_COOKIE" : "READER_COOKIE_2";
    const match = cookie.match(READER_COOKIE_PATTERN);
    if (!match) {
      throw new Error(`${name} must exactly match read_the_bible_reader=<UUID>.`);
    }
    return { cookie, id: match[1].toLowerCase() };
  });

  if (readers.length === 2 && readers[0].id === readers[1].id) {
    throw new Error("READER_COOKIE and READER_COOKIE_2 must contain distinct UUIDs.");
  }
  return readers.map(({ cookie }) => cookie);
}
