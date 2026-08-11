import type { Context } from 'hono'
import { z } from 'zod'
import { ANALYSIS_ERROR_MESSAGE, AnalysisError, analyzeMeal } from '../lib/ai'
import { resolveTimezone } from '../lib/time'
import type { AppBindings, Confidence } from '../types'
import { saveMeal } from '../lib/meals'

const TOLERANCE_SECONDS = 5 * 60
const encoder = new TextEncoder()

const contentSchema = z.object({
  type: z.string(),
  text: z.string().optional(),
}).passthrough()

const webhookSchema = z.object({
  event: z.string(),
  space: z.object({
    id: z.string(),
    platform: z.string(),
    type: z.string().optional(),
  }).passthrough(),
  message: z.object({
    id: z.string(),
    platform: z.string(),
    direction: z.string(),
    timestamp: z.string(),
    sender: z.object({ id: z.string(), platform: z.string() }).passthrough(),
    content: contentSchema,
  }).passthrough(),
}).passthrough()

const attachmentSchema = z.object({
  messageId: z.string().min(1),
  sender: z.string().min(1),
  imageBase64: z.string().min(1).max(5_600_000),
  mimeType: z.string().startsWith('image/'),
  description: z.string().max(2000).optional(),
  timestamp: z.string().datetime().optional(),
})

export async function photonWebhook(c: Context<AppBindings>) {
  const signingSecret = c.env.PHOTON_SIGNING_SECRET
  const userId = c.env.PHOTON_EATER_USER_ID
  const allowedSender = c.env.PHOTON_ALLOWED_SENDER
  if (!signingSecret || !userId || !allowedSender) return c.text('Not configured', 503)

  const rawBody = await c.req.text()
  const timestamp = c.req.header('x-spectrum-timestamp')
  const signature = c.req.header('x-spectrum-signature')
  if (!timestamp || !signature) return c.text('Missing signature', 400)
  if (!isFresh(timestamp) || !(await validSignature(signingSecret, timestamp, rawBody, signature))) {
    return c.text('Unauthorized', 401)
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(rawBody)
  } catch {
    return c.text('Invalid JSON', 400)
  }
  const result = webhookSchema.safeParse(parsed)
  if (!result.success) return c.text('Invalid event', 400)

  const payload = result.data
  if (payload.event !== 'messages') return c.text('ok')
  if (payload.message.direction !== 'inbound') return c.text('ok')
  if (payload.space.platform.toLowerCase() !== 'imessage') return c.text('ok')
  if (payload.space.type && payload.space.type !== 'dm') return c.text('ok')
  if (payload.message.sender.id !== allowedSender) return c.text('ok')

  const content = payload.message.content
  const senderHash = await hashSender(signingSecret, payload.message.sender.id)
  if (content.type !== 'text' || typeof content.text !== 'string') {
    await recordUnsupported(c.env.DB, payload.message.id, userId, senderHash, content.type)
    return c.text('ok')
  }

  const description = content.text.trim()
  if (!description || description.length > 2000) return c.text('ok')
  const inserted = await c.env.DB.prepare(
    `INSERT OR IGNORE INTO inbound_messages
      (id,user_id,channel,sender_hash,status,body,media_count,received_at)
     VALUES (?,?,?,?,?,?,0,?)`,
  ).bind(payload.message.id, userId, 'photon-imessage', senderHash, 'processing', description, payload.message.timestamp).run()
  if (Number(inserted.meta.changes ?? 0) === 0) return c.text('ok')

  c.executionCtx.waitUntil(processText(c.env, payload.message.id, userId, description, payload.message.timestamp))
  return c.text('ok')
}

export async function photonAttachment(c: Context<AppBindings>) {
  const bridgeSecret = c.env.PHOTON_BRIDGE_SECRET
  const userId = c.env.PHOTON_EATER_USER_ID
  const allowedSender = c.env.PHOTON_ALLOWED_SENDER
  if (!bridgeSecret || !userId || !allowedSender) return c.json({ error: 'Not configured' }, 503)

  const authorization = c.req.header('authorization')
  const provided = authorization?.startsWith('Bearer ') ? authorization.slice(7) : ''
  if (!constantTimeEqual(provided, bridgeSecret)) return c.json({ error: 'Unauthorized' }, 401)

  const parsed = attachmentSchema.safeParse(await c.req.json().catch(() => null))
  if (!parsed.success) return c.json({ error: 'Invalid attachment' }, 400)
  if (parsed.data.sender !== allowedSender) return c.json({ error: 'Sender is not allowed' }, 403)

  const existing = await c.env.DB.prepare(
    `SELECT inbound_messages.meal_id, meals.name, meals.calories
     FROM inbound_messages LEFT JOIN meals ON meals.id=inbound_messages.meal_id
     WHERE inbound_messages.id=? AND inbound_messages.user_id=?`,
  ).bind(parsed.data.messageId, userId).first<{ meal_id: string | null; name: string | null; calories: number | null }>()
  if (existing?.meal_id) {
    return c.json({ saved: true, mealId: existing.meal_id, name: existing.name, calories: existing.calories })
  }

  const senderHash = await hashSender(bridgeSecret, parsed.data.sender)
  const receivedAt = parsed.data.timestamp ?? new Date().toISOString()
  await c.env.DB.prepare(
    `INSERT INTO inbound_messages
      (id,user_id,channel,sender_hash,status,body,media_count,received_at,error)
     VALUES (?,?,?,?,?,?,1,?,NULL)
     ON CONFLICT(id) DO UPDATE SET status='processing',body=excluded.body,error=NULL`,
  ).bind(
    parsed.data.messageId,
    userId,
    'photon-imessage',
    senderHash,
    'processing',
    parsed.data.description ?? null,
    receivedAt,
  ).run()

  try {
    const result = await analyzeMeal(c.env, {
      imageBase64: parsed.data.imageBase64,
      mimeType: parsed.data.mimeType,
      description: parsed.data.description ?? '',
    })
    const saved = await saveMeal(c.env.DB, userId, {
      name: result.analysis.name,
      description: parsed.data.description ?? null,
      items: result.analysis.items,
      confidence: result.analysis.confidence as Confidence,
      consumedAt: receivedAt,
    }, await resolveTimezone(c.env.DB, userId, undefined, c.env.DEFAULT_TIMEZONE))
    const calories = result.analysis.items.reduce((sum, item) => sum + item.calories, 0)
    await c.env.DB.prepare(
      'UPDATE inbound_messages SET status=?,meal_id=?,processed_at=? WHERE id=?',
    ).bind('saved', saved.id, new Date().toISOString(), parsed.data.messageId).run()
    return c.json({ saved: true, mealId: saved.id, name: result.analysis.name, calories })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error'
    await c.env.DB.prepare(
      'UPDATE inbound_messages SET status=?,processed_at=?,error=? WHERE id=?',
    ).bind('failed', new Date().toISOString(), message, parsed.data.messageId).run()
    if (error instanceof AnalysisError) return c.json({ error: ANALYSIS_ERROR_MESSAGE }, 502)
    return c.json({ error: 'The meal photo could not be analyzed' }, 500)
  }
}

export async function photonResult(c: Context<AppBindings>) {
  const bridgeSecret = c.env.PHOTON_BRIDGE_SECRET
  const userId = c.env.PHOTON_EATER_USER_ID
  if (!bridgeSecret || !userId) return c.json({ error: 'Not configured' }, 503)
  const authorization = c.req.header('authorization')
  const provided = authorization?.startsWith('Bearer ') ? authorization.slice(7) : ''
  if (!constantTimeEqual(provided, bridgeSecret)) return c.json({ error: 'Unauthorized' }, 401)

  const row = await c.env.DB.prepare(
    `SELECT inbound_messages.status,inbound_messages.error,inbound_messages.meal_id,meals.name,meals.calories
     FROM inbound_messages LEFT JOIN meals ON meals.id=inbound_messages.meal_id
     WHERE inbound_messages.id=? AND inbound_messages.user_id=? AND inbound_messages.channel='photon-imessage'`,
  ).bind(c.req.param('messageId'), userId).first<{
    status: string
    error: string | null
    meal_id: string | null
    name: string | null
    calories: number | null
  }>()
  if (!row) return c.json({ status: 'pending' }, 202)
  if (row.status === 'saved' && row.meal_id) {
    return c.json({ status: 'saved', mealId: row.meal_id, name: row.name, calories: row.calories })
  }
  if (row.status === 'failed') return c.json({ status: 'failed', error: row.error }, 422)
  return c.json({ status: row.status }, 202)
}

async function processText(
  env: AppBindings['Bindings'],
  messageId: string,
  userId: string,
  description: string,
  receivedAt: string,
): Promise<void> {
  try {
    const result = await analyzeMeal(env, { description })
    const saved = await saveMeal(env.DB, userId, {
      name: result.analysis.name,
      description,
      items: result.analysis.items,
      confidence: result.analysis.confidence as Confidence,
      ...(Number.isNaN(Date.parse(receivedAt)) ? {} : { consumedAt: new Date(receivedAt).toISOString() }),
    }, await resolveTimezone(env.DB, userId, undefined, env.DEFAULT_TIMEZONE))
    await env.DB.prepare(
      'UPDATE inbound_messages SET status=?,meal_id=?,processed_at=? WHERE id=?',
    ).bind('saved', saved.id, new Date().toISOString(), messageId).run()
  } catch (error) {
    await env.DB.prepare(
      'UPDATE inbound_messages SET status=?,processed_at=?,error=? WHERE id=?',
    ).bind(
      'failed',
      new Date().toISOString(),
      error instanceof Error ? error.message : 'Unknown error',
      messageId,
    ).run()
  }
}

async function recordUnsupported(
  db: D1Database,
  messageId: string,
  userId: string,
  senderHash: string,
  contentType: string,
): Promise<void> {
  const now = new Date().toISOString()
  await db.prepare(
    `INSERT OR IGNORE INTO inbound_messages
      (id,user_id,channel,sender_hash,status,body,media_count,received_at,processed_at,error)
     VALUES (?,?,?,?,?,NULL,1,?,?,?)`,
  ).bind(
    messageId,
    userId,
    'photon-imessage',
    senderHash,
    'unsupported',
    now,
    now,
    `Photon webhook ${contentType} events do not include attachment bytes`,
  ).run()
}

function isFresh(timestamp: string): boolean {
  const seconds = Number(timestamp)
  if (!Number.isFinite(seconds)) return false
  return Math.abs(Math.floor(Date.now() / 1000) - seconds) <= TOLERANCE_SECONDS
}

async function validSignature(secret: string, timestamp: string, body: string, signature: string): Promise<boolean> {
  const expected = `v0=${await hmacHex(secret, `v0:${timestamp}:${body}`)}`
  return constantTimeEqual(expected, signature)
}

function constantTimeEqual(expected: string, provided: string): boolean {
  if (expected.length !== provided.length) return false
  let difference = 0
  for (let index = 0; index < expected.length; index += 1) {
    difference |= expected.charCodeAt(index) ^ provided.charCodeAt(index)
  }
  return difference === 0
}

async function hashSender(secret: string, sender: string): Promise<string> {
  return hmacHex(secret, sender)
}

async function hmacHex(secret: string, value: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const bytes = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(value)))
  return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}
