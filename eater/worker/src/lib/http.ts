import type { Context } from 'hono'
import type { AppBindings } from '../types'

// Query limits are bound straight into D1. A missing or garbage value must
// fall back to the route default rather than reach SQLite as NaN.
export function parseLimit(value: string | undefined, fallback: number, max = 5000): number {
  if (value === undefined || value.trim() === '') return fallback
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(max, Math.max(1, Math.trunc(parsed)))
}

// c.req.json() throws on a malformed body; callers turn null into a 400
// instead of letting the generic 500 handler catch a client mistake.
export async function jsonBody(c: Context<AppBindings>): Promise<Record<string, unknown> | null> {
  try {
    const body = await c.req.json()
    if (!body || typeof body !== 'object' || Array.isArray(body)) return null
    return body as Record<string, unknown>
  } catch {
    return null
  }
}

export const INVALID_JSON = 'Invalid JSON body'
