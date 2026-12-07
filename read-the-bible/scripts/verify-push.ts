// Proof that the hand-rolled Web Push crypto in src/push.ts is actually
// correct, run with `node scripts/verify-push.ts`.
//
// Nothing here mocks the code under test. It stands in for the two parties a
// real push has on the other end:
//
//   1. The browser. It generates a P-256 key pair and a 16-byte auth secret,
//      hands over the public half exactly as PushSubscription.toJSON() would,
//      then decrypts what sendPush() produced by following RFC 8291 in the
//      other direction. If the plaintext comes back byte for byte, every step
//      — ECDH, the two HKDF passes, the nonce, the record framing — agreed.
//   2. The push service. It takes the request, verifies the ES256 JWT against
//      the public key the Authorization header itself advertises, and holds
//      the claims to RFC 8292.
//
// The keys are the real ones: VAPID_PUBLIC_KEY out of wrangler.jsonc and
// VAPID_PRIVATE_KEY out of .dev.vars. So a pass also proves the configured
// pair is a genuine pair — the failure this would otherwise hide until the
// first push went out is someone regenerating one half and not the other.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { encodeBase64Url, decodeBase64Url, sendPush, type VapidKeys } from "../src/push.ts";

const root = new URL("..", import.meta.url);
const read = (name: string): string => readFileSync(fileURLToPath(new URL(name, root)), "utf8");

const capture = (source: string, pattern: RegExp, label: string): string => {
  const match = source.match(pattern);
  if (!match) throw new Error(`${label} not found — cannot verify anything without it.`);
  return match[1];
};

// wrangler.jsonc is JSONC and .dev.vars is not JSON at all, so both are read
// the blunt way rather than pulling in a parser for two lines.
const keys: VapidKeys = {
  publicKey: capture(read("wrangler.jsonc"), /"VAPID_PUBLIC_KEY"\s*:\s*"([^"]+)"/, "VAPID_PUBLIC_KEY in wrangler.jsonc"),
  privateKey: capture(read(".dev.vars"), /^VAPID_PRIVATE_KEY\s*=\s*"?([^"\s]+)"?/m, "VAPID_PRIVATE_KEY in .dev.vars"),
};

const ENDPOINT = "https://fcm.googleapis.com/fcm/send/verification-only";
const SUBJECT = "mailto:from@readthebible.nyc";
const PAYLOAD = {
  title: "Today’s reading is ready",
  body: "Genesis 1, Matthew 1, 1 Thessalonians 1…",
  url: "/",
  tag: "daily-reading",
};

const encoder = new TextEncoder();
const checks: string[] = [];
const check = (label: string, condition: boolean, detail = ""): void => {
  if (!condition) throw new Error(`FAILED: ${label}${detail ? ` — ${detail}` : ""}`);
  checks.push(label);
};

const hkdf = async (salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, length: number): Promise<Uint8Array> => {
  const key = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, length * 8));
};

const concat = (...parts: Uint8Array[]): Uint8Array => {
  const joined = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  for (const part of parts) { joined.set(part, offset); offset += part.length; }
  return joined;
};

// ---------------------------------------------------------------------------
// Stand in for the browser: a subscription nobody but this script can read.
// ---------------------------------------------------------------------------
const ua = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
const uaPublic = new Uint8Array(await crypto.subtle.exportKey("raw", ua.publicKey));
const authSecret = crypto.getRandomValues(new Uint8Array(16));
const subscription = {
  endpoint: ENDPOINT,
  p256dh: encodeBase64Url(uaPublic),
  auth: encodeBase64Url(authSecret),
};

// ---------------------------------------------------------------------------
// Stand in for the push service: take the request instead of sending it.
// ---------------------------------------------------------------------------
let request: { url: string; headers: Headers; body: Uint8Array } | null = null;
globalThis.fetch = (async (url: string | URL, init: RequestInit) => {
  request = {
    url: String(url),
    headers: new Headers(init.headers),
    body: new Uint8Array(init.body as ArrayBuffer),
  };
  return new Response(null, { status: 201 });
}) as typeof fetch;

const result = await sendPush(subscription, PAYLOAD, keys, SUBJECT);
check("sendPush reports success on a 201", result.ok);
if (!request) throw new Error("FAILED: sendPush never called fetch.");
const sent = request as { url: string; headers: Headers; body: Uint8Array };

check("posts to the subscription endpoint", sent.url === ENDPOINT);
check("declares aes128gcm content-encoding", sent.headers.get("content-encoding") === "aes128gcm");
check("sends a TTL", Number(sent.headers.get("ttl")) > 0);

// ---------------------------------------------------------------------------
// 1. Decrypt the record as the browser would (RFC 8291 §3.4, RFC 8188 framing).
// ---------------------------------------------------------------------------
const body = sent.body;
const salt = body.subarray(0, 16);
const recordSize = new DataView(body.buffer, body.byteOffset, body.byteLength).getUint32(16);
const keyLength = body[20];
check("record size header is 4096", recordSize === 4096, String(recordSize));
check("key id length is a P-256 point", keyLength === 65, String(keyLength));

const asPublic = body.subarray(21, 21 + keyLength);
const ciphertext = body.subarray(21 + keyLength);
check("body is header + key + ciphertext with a GCM tag", ciphertext.length > 16);

const shared = new Uint8Array(await crypto.subtle.deriveBits(
  { name: "ECDH", public: await crypto.subtle.importKey("raw", asPublic, { name: "ECDH", namedCurve: "P-256" }, false, []) },
  ua.privateKey,
  256,
));
// The key agreement is bound to both public keys and to this subscription's
// auth secret; getting the order or the labels wrong fails the tag below.
const ikm = await hkdf(authSecret, shared, concat(encoder.encode("WebPush: info\0"), uaPublic, asPublic), 32);
const contentKey = await hkdf(salt, ikm, encoder.encode("Content-Encoding: aes128gcm\0"), 16);
const nonce = await hkdf(salt, ikm, encoder.encode("Content-Encoding: nonce\0"), 12);

let decrypted: Uint8Array;
try {
  decrypted = new Uint8Array(await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: nonce, tagLength: 128 },
    await crypto.subtle.importKey("raw", contentKey, "AES-GCM", false, ["decrypt"]),
    ciphertext,
  ));
} catch {
  throw new Error("FAILED: the record did not decrypt — the GCM tag rejected it.");
}
check("last-record delimiter is 0x02", decrypted[decrypted.length - 1] === 0x02);
const plaintext = new TextDecoder().decode(decrypted.subarray(0, -1));
check("payload round-trips byte for byte", plaintext === JSON.stringify(PAYLOAD), plaintext);

// A second message to the same subscription must not encrypt identically, or
// the per-message key pair and salt are not doing their job.
request = null;
await sendPush(subscription, PAYLOAD, keys, SUBJECT);
const second = (request as unknown as { body: Uint8Array }).body;
check("two sends of the same payload differ", Buffer.compare(Buffer.from(body), Buffer.from(second)) !== 0);

// ---------------------------------------------------------------------------
// 2. Verify the VAPID token as the push service would (RFC 8292).
// ---------------------------------------------------------------------------
const authorization = sent.headers.get("authorization") ?? "";
check("uses the vapid authorization scheme", authorization.startsWith("vapid "));
const token = capture(authorization, /t=([^,\s]+)/, "the t= token");
const advertised = capture(authorization, /k=([^,\s]+)/, "the k= key");
check("advertises the configured public key", advertised === keys.publicKey);

const [header, claims, signature] = token.split(".");
const decodeSegment = (segment: string): Record<string, unknown> =>
  JSON.parse(new TextDecoder().decode(decodeBase64Url(segment)));
check("JWT has three segments", Boolean(header && claims && signature));
check("header declares ES256", decodeSegment(header).alg === "ES256", String(decodeSegment(header).alg));
check("signature is a raw r‖s pair", decodeBase64Url(signature).length === 64);

// The signature is checked against the key from the header itself, which is
// the same key browsers pinned at subscribe time — so this is exactly the
// question a push service asks.
const verified = await crypto.subtle.verify(
  { name: "ECDSA", hash: "SHA-256" },
  await crypto.subtle.importKey("raw", decodeBase64Url(advertised), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]),
  decodeBase64Url(signature),
  encoder.encode(`${header}.${claims}`),
);
check("ES256 signature verifies against the public key", verified);

const payload = decodeSegment(claims) as { aud?: string; sub?: string; exp?: number };
check("aud is the push service origin only", payload.aud === new URL(ENDPOINT).origin, String(payload.aud));
check("sub is the sender mailto", payload.sub === SUBJECT, String(payload.sub));
const lifetime = (payload.exp ?? 0) - Math.floor(Date.now() / 1000);
check("exp is in the future and within 24h", lifetime > 0 && lifetime <= 86400, `${lifetime}s`);

// A token minted for one service must not be usable at another.
check("aud is not the full endpoint", payload.aud !== ENDPOINT);

console.log(checks.map((label) => `  ok  ${label}`).join("\n"));
console.log(`\n${checks.length} checks passed. Web Push crypto verified end to end.`);
