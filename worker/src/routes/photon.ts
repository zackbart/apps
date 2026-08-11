import type { Context } from 'hono'
import { z } from 'zod'
import { ANALYSIS_ERROR_MESSAGE, AnalysisError } from '../lib/ai'
import {
  claimChannelPollVote,
  claimChannelPrompt,
  classifyPromptReply,
  createChannelPrompt,
  expireOpenChannelPrompts,
  finishChannelPrompt,
  getActiveChannelPrompt,
  getChannelPromptBySource,
  promptView,
  registerChannelPoll,
  reopenChannelPrompt,
  type ChannelPrompt,
  type PromptView,
} from '../lib/channel-prompts'
import { refineSavedMeal, startMeal } from '../lib/meal-workflow'
import { getLogicalDate, resolveTimezone } from '../lib/time'
import type { AppBindings } from '../types'

const CHANNEL = 'photon-imessage'
const TOLERANCE_SECONDS = 5 * 60
const encoder = new TextEncoder()

const contentSchema = z.object({
  type: z.string(),
  text: z.string().optional(),
}).passthrough()

const pollOptionSchema = z.object({
  type: z.literal('poll_option'),
  option: z.object({ title: z.string().min(1).max(200) }),
  poll: z.object({
    type: z.literal('poll'),
    title: z.string().optional().default(''),
  }).passthrough(),
  selected: z.boolean(),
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

const pollRegistrationSchema = z.object({ pollGuid: z.string().min(1).max(500) })
const bridgePollVoteSchema = z.object({
  messageId: z.string().min(1).max(1000),
  sender: z.string().min(1).max(500),
  optionTitle: z.string().min(1).max(200),
  timestamp: z.string().datetime().optional(),
})

type PhotonMealResult = {
  status: 'saved'
  saved: true
  mealId: string
  name: string
  calories: number
  prompt?: PromptView
}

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
  if (content.type === 'poll_option') {
    const vote = pollOptionSchema.safeParse(content)
    if (!vote.success || !vote.data.selected) return c.text('ok')
    const inserted = await recordInbound(
      c.env.DB,
      payload.message.id,
      userId,
      senderHash,
      vote.data.option.title,
      payload.message.timestamp,
    )
    if (inserted) {
      c.executionCtx.waitUntil(processPollVote(
        c.env,
        payload.message.id,
        userId,
        vote.data.option.title,
      ))
    }
    return c.text('ok')
  }

  if (content.type !== 'text' || typeof content.text !== 'string') {
    await recordUnsupported(c.env.DB, payload.message.id, userId, senderHash, content.type)
    return c.text('ok')
  }

  const description = content.text.trim()
  if (!description || description.length > 2000) return c.text('ok')
  const inserted = await recordInbound(
    c.env.DB,
    payload.message.id,
    userId,
    senderHash,
    description,
    payload.message.timestamp,
  )
  if (!inserted) return c.text('ok')

  c.executionCtx.waitUntil(processText(c.env, payload.message.id, userId, description, payload.message.timestamp))
  return c.text('ok')
}

export async function photonAttachment(c: Context<AppBindings>) {
  const auth = authorizeBridge(c)
  if ('response' in auth) return auth.response

  const parsed = attachmentSchema.safeParse(await c.req.json().catch(() => null))
  if (!parsed.success) return c.json({ error: 'Invalid attachment' }, 400)
  if (parsed.data.sender !== auth.allowedSender) return c.json({ error: 'Sender is not allowed' }, 403)

  const existing = await c.env.DB.prepare(
    `SELECT inbound_messages.meal_id, meals.name, meals.calories
     FROM inbound_messages LEFT JOIN meals ON meals.id=inbound_messages.meal_id
     WHERE inbound_messages.id=? AND inbound_messages.user_id=?`,
  ).bind(parsed.data.messageId, auth.userId).first<{ meal_id: string | null; name: string | null; calories: number | null }>()
  if (existing?.meal_id) {
    const prompt = await activePromptForSource(c.env.DB, auth.userId, parsed.data.messageId)
    return c.json({
      status: 'saved',
      saved: true,
      mealId: existing.meal_id,
      name: existing.name,
      calories: existing.calories,
      ...(prompt ? { prompt } : {}),
    })
  }

  const senderHash = await hashSender(auth.bridgeSecret, parsed.data.sender)
  const receivedAt = parsed.data.timestamp ?? new Date().toISOString()
  await c.env.DB.prepare(
    `INSERT INTO inbound_messages
      (id,user_id,channel,sender_hash,status,body,media_count,received_at,error)
     VALUES (?,?,?,?,?,?,1,?,NULL)
     ON CONFLICT(id) DO UPDATE SET status='processing',body=excluded.body,error=NULL`,
  ).bind(
    parsed.data.messageId,
    auth.userId,
    CHANNEL,
    senderHash,
    'processing',
    parsed.data.description ?? null,
    receivedAt,
  ).run()

  try {
    const saved = await savePhotonMeal(c.env, auth.userId, parsed.data.messageId, {
      imageBase64: parsed.data.imageBase64,
      mimeType: parsed.data.mimeType,
      description: parsed.data.description ?? '',
      receivedAt,
    })
    await markInbound(c.env.DB, parsed.data.messageId, 'saved', saved.mealId)
    return c.json(saved)
  } catch (error) {
    await failInbound(c.env.DB, parsed.data.messageId, error)
    if (error instanceof AnalysisError) return c.json({ error: ANALYSIS_ERROR_MESSAGE }, 502)
    return c.json({ error: 'The meal photo could not be analyzed' }, 500)
  }
}

export async function photonRegisterPoll(c: Context<AppBindings>) {
  const auth = authorizeBridge(c)
  if ('response' in auth) return auth.response
  const parsed = pollRegistrationSchema.safeParse(await c.req.json().catch(() => null))
  if (!parsed.success) return c.json({ error: 'Invalid poll registration' }, 400)
  const promptId = c.req.param('promptId')
  if (!promptId) return c.json({ error: 'Prompt is required' }, 400)
  const registered = await registerChannelPoll(c.env.DB, auth.userId, promptId, parsed.data.pollGuid)
  return registered ? c.json({ registered: true }) : c.json({ error: 'Prompt not found or expired' }, 404)
}

export async function photonPollVote(c: Context<AppBindings>) {
  const auth = authorizeBridge(c)
  if ('response' in auth) return auth.response
  const parsed = bridgePollVoteSchema.safeParse(await c.req.json().catch(() => null))
  if (!parsed.success) return c.json({ error: 'Invalid poll vote' }, 400)
  if (parsed.data.sender !== auth.allowedSender) return c.json({ error: 'Sender is not allowed' }, 403)

  const senderHash = await hashSender(auth.bridgeSecret, parsed.data.sender)
  const inserted = await recordInbound(
    c.env.DB,
    parsed.data.messageId,
    auth.userId,
    senderHash,
    parsed.data.optionTitle,
    parsed.data.timestamp ?? new Date().toISOString(),
  )
  if (inserted) {
    c.executionCtx.waitUntil(processPollVote(
      c.env,
      parsed.data.messageId,
      auth.userId,
      parsed.data.optionTitle,
    ))
  }
  return c.json({ accepted: true }, inserted ? 202 : 200)
}

export async function photonResult(c: Context<AppBindings>) {
  const auth = authorizeBridge(c)
  if ('response' in auth) return auth.response
  const messageId = c.req.param('messageId')
  if (!messageId) return c.json({ error: 'Message is required' }, 400)

  const row = await c.env.DB.prepare(
    `SELECT inbound_messages.status,inbound_messages.error,inbound_messages.meal_id,meals.name,meals.calories
     FROM inbound_messages LEFT JOIN meals ON meals.id=inbound_messages.meal_id
     WHERE inbound_messages.id=? AND inbound_messages.user_id=? AND inbound_messages.channel=?`,
  ).bind(messageId, auth.userId, CHANNEL).first<{
    status: string
    error: string | null
    meal_id: string | null
    name: string | null
    calories: number | null
  }>()
  if (!row) return c.json({ status: 'pending' }, 202)
  if ((row.status === 'saved' || row.status === 'updated') && row.meal_id) {
    const prompt = row.status === 'saved'
      ? await activePromptForSource(c.env.DB, auth.userId, messageId)
      : null
    return c.json({
      status: row.status,
      mealId: row.meal_id,
      name: row.name,
      calories: row.calories,
      ...(prompt ? { prompt } : {}),
    })
  }
  if (row.status === 'failed') return c.json({ status: 'failed', error: row.error }, 422)
  if (['accepted', 'cancelled', 'undone', 'ignored'].includes(row.status)) return c.json({ status: row.status })
  return c.json({ status: row.status }, 202)
}

async function processText(
  env: AppBindings['Bindings'],
  messageId: string,
  userId: string,
  description: string,
  receivedAt: string,
): Promise<void> {
  let claimedPrompt: ChannelPrompt | null = null
  try {
    const activePrompt = await getActiveChannelPrompt(env.DB, userId, CHANNEL)
    if (activePrompt) {
      const reply = classifyPromptReply(description, activePrompt)
      if (reply.kind !== 'new-meal' && await claimChannelPrompt(env.DB, activePrompt.id, userId)) {
        claimedPrompt = activePrompt
        if (reply.kind === 'answer') {
          await applyPromptAnswer(env, userId, messageId, activePrompt, reply.value)
        } else if (reply.kind === 'undo') {
          await env.DB.prepare('DELETE FROM meals WHERE id=? AND user_id=?').bind(activePrompt.targetMealId, userId).run()
          await markInbound(env.DB, messageId, 'undone')
        } else {
          await finishChannelPrompt(env.DB, activePrompt.id, userId, reply.kind === 'accept' ? 'accepted' : 'cancelled')
          await markInbound(env.DB, messageId, reply.kind === 'accept' ? 'accepted' : 'cancelled', activePrompt.targetMealId)
        }
        return
      }
    }

    const saved = await savePhotonMeal(env, userId, messageId, { description, receivedAt })
    await markInbound(env.DB, messageId, 'saved', saved.mealId)
  } catch (error) {
    if (claimedPrompt) await reopenChannelPrompt(env.DB, claimedPrompt.id, userId, errorMessage(error))
    await failInbound(env.DB, messageId, error)
  }
}

async function processPollVote(
  env: AppBindings['Bindings'],
  messageId: string,
  userId: string,
  optionTitle: string,
): Promise<void> {
  let prompt: ChannelPrompt | null = null
  try {
    const claimed = await claimChannelPollVote(env.DB, userId, CHANNEL, messageId, optionTitle)
    if (!claimed) {
      await markInbound(env.DB, messageId, 'ignored')
      return
    }
    prompt = claimed.prompt
    await applyPromptAnswer(env, userId, messageId, prompt, claimed.value)
  } catch (error) {
    if (prompt) await reopenChannelPrompt(env.DB, prompt.id, userId, errorMessage(error))
    await failInbound(env.DB, messageId, error)
  }
}

async function applyPromptAnswer(
  env: AppBindings['Bindings'],
  userId: string,
  messageId: string,
  prompt: ChannelPrompt,
  answer: string,
): Promise<void> {
  const instruction = `${prompt.question} Answer: ${answer}`
  const meal = await refineSavedMeal(env, userId, prompt.targetMealId, instruction)
  if (!meal) throw new Error('Prompt meal no longer exists')
  await finishChannelPrompt(env.DB, prompt.id, userId, 'answered', answer)
  await markInbound(env.DB, messageId, 'updated', prompt.targetMealId)
}

async function savePhotonMeal(
  env: AppBindings['Bindings'],
  userId: string,
  messageId: string,
  intake: {
    description: string
    receivedAt: string
    imageBase64?: string
    mimeType?: string
  },
): Promise<PhotonMealResult> {
  const timezone = await resolveTimezone(env.DB, userId, undefined, env.DEFAULT_TIMEZONE)
  const consumedAt = validInstant(intake.receivedAt)
  const result = await startMeal(env, userId, {
    ...(intake.imageBase64 ? { imageBase64: intake.imageBase64 } : {}),
    ...(intake.mimeType ? { mimeType: intake.mimeType } : {}),
    description: intake.description,
    consumedAt,
    consumedDate: getLogicalDate(consumedAt, timezone),
    mealType: null,
  }, timezone, 'save-with-assumptions')
  if (result.status !== 'saved') throw new Error('Photon intake unexpectedly created a draft')
  const calories = result.analysis.items.reduce((sum, item) => sum + item.calories, 0)
  const question = result.analysis.questions[0]
  const prompt = question
    ? promptView(await createChannelPrompt(env.DB, {
      userId,
      channel: CHANNEL,
      sourceMessageId: messageId,
      targetMealId: result.saved.id,
      question,
    }))
    : undefined
  // Creating a prompt replaces the old one in its D1 batch. A confident meal
  // has no prompt, so explicitly move the channel past any prior question.
  if (!question) await expireOpenChannelPrompts(env.DB, userId, CHANNEL)
  return {
    status: 'saved',
    saved: true,
    mealId: result.saved.id,
    name: result.analysis.name,
    calories,
    ...(prompt ? { prompt } : {}),
  }
}

async function activePromptForSource(
  db: D1Database,
  userId: string,
  sourceMessageId: string,
): Promise<PromptView | null> {
  const prompt = await getChannelPromptBySource(db, userId, CHANNEL, sourceMessageId)
  return prompt?.status === 'open' && prompt.expiresAt > new Date().toISOString() ? promptView(prompt) : null
}

async function recordInbound(
  db: D1Database,
  messageId: string,
  userId: string,
  senderHash: string,
  body: string,
  receivedAt: string,
): Promise<boolean> {
  const inserted = await db.prepare(
    `INSERT OR IGNORE INTO inbound_messages
      (id,user_id,channel,sender_hash,status,body,media_count,received_at)
     VALUES (?,?,?,?,?,?,0,?)`,
  ).bind(messageId, userId, CHANNEL, senderHash, 'processing', body, receivedAt).run()
  return Number(inserted.meta.changes ?? 0) === 1
}

async function markInbound(
  db: D1Database,
  messageId: string,
  status: string,
  mealId?: string,
): Promise<void> {
  await db.prepare(
    'UPDATE inbound_messages SET status=?,meal_id=?,processed_at=?,error=NULL WHERE id=?',
  ).bind(status, mealId ?? null, new Date().toISOString(), messageId).run()
}

async function failInbound(db: D1Database, messageId: string, error: unknown): Promise<void> {
  await db.prepare(
    'UPDATE inbound_messages SET status=?,processed_at=?,error=? WHERE id=?',
  ).bind('failed', new Date().toISOString(), errorMessage(error), messageId).run()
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
    CHANNEL,
    senderHash,
    'unsupported',
    now,
    now,
    `Photon webhook ${contentType} events do not include attachment bytes`,
  ).run()
}

function authorizeBridge(c: Context<AppBindings>):
  | { bridgeSecret: string; userId: string; allowedSender: string }
  | { response: Response } {
  const bridgeSecret = c.env.PHOTON_BRIDGE_SECRET
  const userId = c.env.PHOTON_EATER_USER_ID
  const allowedSender = c.env.PHOTON_ALLOWED_SENDER
  if (!bridgeSecret || !userId || !allowedSender) return { response: c.json({ error: 'Not configured' }, 503) }
  const authorization = c.req.header('authorization')
  const provided = authorization?.startsWith('Bearer ') ? authorization.slice(7) : ''
  if (!constantTimeEqual(provided, bridgeSecret)) return { response: c.json({ error: 'Unauthorized' }, 401) }
  return { bridgeSecret, userId, allowedSender }
}

function validInstant(value: string): string {
  return Number.isNaN(Date.parse(value)) ? new Date().toISOString() : new Date(value).toISOString()
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Unknown error'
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
