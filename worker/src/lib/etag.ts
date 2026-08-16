import type { Context } from 'hono'
import type { AppBindings } from '../types'

// Conditional-request support for the read-heavy GETs the iOS app polls.
// The DB work still runs on every request; the win is response bytes and
// client-side JSON decode, not D1 time.

// Authenticated data: never store in a shared cache, and always revalidate
// rather than serve a stale copy from the client's own cache.
const CACHE_CONTROL = 'private, no-cache'

const encoder = new TextEncoder()

/** Weak ETag over the exact serialized body: `W/"<sha-256 hex>"`. */
export async function weakETag(body: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(body))
  const hex = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
  return `W/"${hex}"`
}

/** Strip the optional weak validator prefix so comparisons are weak (RFC 9110 §8.8.3.2). */
function normalize(tag: string): string {
  const trimmed = tag.trim()
  return trimmed.startsWith('W/') ? trimmed.slice(2) : trimmed
}

/**
 * True when `If-None-Match` matches. Handles `*`, comma-separated lists, and
 * the `W/` prefix on either side. Our tags are hex, so they never contain a
 * comma and a plain split is safe.
 */
export function ifNoneMatchSatisfied(header: string | undefined, etag: string): boolean {
  if (!header) return false
  const target = normalize(etag)
  return header.split(',').some((candidate) => {
    const value = normalize(candidate)
    return value === '*' || value === target
  })
}

/**
 * Serialize `payload` once, hash it into a weak ETag, and answer either
 * `304 Not Modified` (empty body) or the same JSON the caller would have
 * returned from `c.json(payload)`. Response shape is unchanged; only the
 * `ETag` and `Cache-Control` headers are added.
 */
export async function jsonWithETag(c: Context<AppBindings>, payload: unknown): Promise<Response> {
  const body = JSON.stringify(payload)
  const etag = await weakETag(body)
  const headers = { ETag: etag, 'Cache-Control': CACHE_CONTROL }
  if (ifNoneMatchSatisfied(c.req.header('if-none-match'), etag)) {
    return c.body(null, 304, headers)
  }
  return c.body(body, 200, { ...headers, 'Content-Type': 'application/json' })
}
