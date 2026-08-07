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
