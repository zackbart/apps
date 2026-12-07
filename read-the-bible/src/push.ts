// Web Push, hand-rolled on WebCrypto.
//
// Two specs meet here. RFC 8291 says how to encrypt a payload so only the
// browser that gave us its keys can read it: agree a secret with ECDH, bind it
// to both public keys, run it through HKDF into a content key and a nonce, and
// seal one AES-128-GCM record. RFC 8292 (VAPID) says how to identify this
// server to the push service: an ES256 JWT naming the service as its audience.
//
// Every primitive is in WebCrypto already, so this is ~150 lines against three
// transitive dependencies for the same thing. The push service is spoken to
// with plain fetch, which is the part Workers is best at.

export type PushSubscriptionRecord = {
  endpoint: string;
  p256dh: string;
  auth: string;
};

// The public key is the 65-byte uncompressed P-256 point the browser needs as
// its applicationServerKey; the private key is the 32-byte scalar. Both are
// base64url, which is the form every other Web Push tool passes them around in.
export type VapidKeys = {
  publicKey: string;
  privateKey: string;
};

export type PushResult =
  | { ok: true }
  | { ok: false; gone: boolean; status: number; detail: string };

const encoder = new TextEncoder();

// One record holds the whole payload; 4096 is the size every push service is
// required to accept.
const RECORD_SIZE = 4096;
const VAPID_LIFETIME_SECONDS = 12 * 60 * 60;

// Every byte array here ends up in WebCrypto, whose BufferSource will not take
// a view over a SharedArrayBuffer — so the buffer type is pinned rather than
// left as the default ArrayBufferLike. Without it none of these calls typecheck.
export const decodeBase64Url = (value: string): Uint8Array<ArrayBuffer> => {
  const base64 = value.replaceAll("-", "+").replaceAll("_", "/");
  const binary = atob(base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), "="));
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
};

export const encodeBase64Url = (value: ArrayBuffer | Uint8Array): string => {
  const bytes = value instanceof Uint8Array ? value : new Uint8Array(value);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
};

const concat = (...parts: Uint8Array[]): Uint8Array<ArrayBuffer> => {
  const joined = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    joined.set(part, offset);
    offset += part.length;
  }
  return joined;
};

// WebCrypto's HKDF does extract and expand in one call, which is exactly the
// shape both specs use it in.
const hkdf = async (
  salt: Uint8Array<ArrayBuffer>,
  ikm: Uint8Array<ArrayBuffer>,
  info: Uint8Array<ArrayBuffer>,
  length: number,
): Promise<Uint8Array<ArrayBuffer>> => {
  const key = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, length * 8);
  return new Uint8Array(bits);
};

// A P-256 private key is only importable alongside its public coordinates, and
// the uncompressed point in VAPID_PUBLIC_KEY is exactly those two coordinates
// with a 0x04 tag in front — so the pair reassembles into a JWK with no second
// secret to store.
const signingKey = async (keys: VapidKeys): Promise<CryptoKey> => {
  const point = decodeBase64Url(keys.publicKey);
  if (point.length !== 65 || point[0] !== 0x04) {
    throw new Error("VAPID_PUBLIC_KEY is not an uncompressed P-256 point.");
  }
  // The stored secret is decoded and re-encoded rather than passed through:
  // JWK's "d" must be unpadded url-safe base64 exactly, and a secret pasted
  // with padding, +/ alphabet, or a trailing newline fails the import with
  // an unhelpful DataError. The bytes are what matter, not the spelling.
  const scalar = decodeBase64Url(keys.privateKey.trim());
  if (scalar.length !== 32) {
    throw new Error("VAPID_PRIVATE_KEY does not decode to a 32-byte P-256 scalar.");
  }
  return crypto.subtle.importKey(
    "jwk",
    {
      kty: "EC",
      crv: "P-256",
      x: encodeBase64Url(point.subarray(1, 33)),
      y: encodeBase64Url(point.subarray(33, 65)),
      d: encodeBase64Url(scalar),
    },
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );
};

// RFC 8292. The audience is the push service's origin and nothing more of the
// endpoint, so one token is not usable against a different service.
const authorizationHeader = async (audience: string, subject: string, keys: VapidKeys): Promise<string> => {
  const segment = (value: unknown): string => encodeBase64Url(encoder.encode(JSON.stringify(value)));
  const signed = `${segment({ typ: "JWT", alg: "ES256" })}.${segment({
    aud: audience,
    exp: Math.floor(Date.now() / 1000) + VAPID_LIFETIME_SECONDS,
    sub: subject,
  })}`;
  // ECDSA in WebCrypto already produces the raw r‖s pair that JWS wants.
  const signature = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    await signingKey(keys),
    encoder.encode(signed),
  );
  return `vapid t=${signed}.${encodeBase64Url(signature)}, k=${keys.publicKey}`;
};

// RFC 8291 §3.4 with the RFC 8188 aes128gcm framing. Exported so a test can
// hold it against a known key pair.
export async function encryptPayload(
  subscription: Pick<PushSubscriptionRecord, "p256dh" | "auth">,
  plaintext: Uint8Array,
): Promise<Uint8Array<ArrayBuffer>> {
  const uaPublic = decodeBase64Url(subscription.p256dh);
  const authSecret = decodeBase64Url(subscription.auth);

  // A fresh key pair per message: the salt and this key are what make two
  // notifications to the same device encrypt differently.
  const local = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey("raw", local.publicKey));
  const shared = new Uint8Array(await crypto.subtle.deriveBits(
    {
      name: "ECDH",
      public: await crypto.subtle.importKey("raw", uaPublic, { name: "ECDH", namedCurve: "P-256" }, false, []),
    },
    local.privateKey,
    256,
  ));

  // The shared secret is bound to both public keys and to the subscription's
  // own auth secret before it becomes keying material, so a record cannot be
  // replayed at another subscription.
  const ikm = await hkdf(
    authSecret,
    shared,
    concat(encoder.encode("WebPush: info\0"), uaPublic, asPublic),
    32,
  );
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const contentKey = await hkdf(salt, ikm, encoder.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, encoder.encode("Content-Encoding: nonce\0"), 12);

  const ciphertext = new Uint8Array(await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: nonce, tagLength: 128 },
    await crypto.subtle.importKey("raw", contentKey, "AES-GCM", false, ["encrypt"]),
    // 0x02 is RFC 8188's last-record delimiter. There is only one record, so
    // no padding is needed beyond it.
    concat(plaintext, Uint8Array.of(0x02)),
  ));

  // salt ‖ record size ‖ key length ‖ our public key ‖ ciphertext.
  const header = new Uint8Array(21);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, RECORD_SIZE);
  header[20] = asPublic.length;
  return concat(header, asPublic, ciphertext);
}

/**
 * Deliver one notification. Never throws for a push-service refusal: the
 * caller decides what a status means, and `gone` marks the two that mean the
 * subscription is dead and should be forgotten.
 */
export async function sendPush(
  subscription: PushSubscriptionRecord,
  payload: unknown,
  keys: VapidKeys,
  subject: string,
  ttlSeconds = VAPID_LIFETIME_SECONDS,
): Promise<PushResult> {
  const endpoint = new URL(subscription.endpoint);
  const body = await encryptPayload(subscription, encoder.encode(JSON.stringify(payload)));
  const response = await fetch(endpoint.toString(), {
    method: "POST",
    headers: {
      authorization: await authorizationHeader(endpoint.origin, subject, keys),
      "content-encoding": "aes128gcm",
      "content-type": "application/octet-stream",
      ttl: String(ttlSeconds),
      urgency: "normal",
    },
    body,
  });
  if (response.ok) return { ok: true };
  return {
    ok: false,
    // 404 and 410 are the push service saying this endpoint is gone for good.
    // Everything else may be transient and is worth the next hour's attempt.
    gone: response.status === 404 || response.status === 410,
    status: response.status,
    detail: (await response.text().catch(() => "")).slice(0, 200),
  };
}
