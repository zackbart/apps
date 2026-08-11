import type { MealQuestion } from '../types'

const PROMPT_TTL_MS = 60 * 60 * 1000
const POLL_TITLE_LIMIT = 60
const OPTION_TITLE_LIMIT = 30

export type ChannelPromptStatus =
  | 'open'
  | 'processing'
  | 'answered'
  | 'accepted'
  | 'cancelled'
  | 'expired'
  | 'failed'

export type ChannelPromptOption = {
  title: string
  value: string
}

export type ChannelPrompt = {
  id: string
  userId: string
  channel: string
  sourceMessageId: string
  targetMealId: string
  questionId: string
  question: string
  pollTitle: string
  options: ChannelPromptOption[]
  assumed: string
  pollGuid: string | null
  status: ChannelPromptStatus
  expiresAt: string
}

export type PromptView = {
  promptId: string
  question: string
  options: string[]
  assumed: string
}

export type PromptReply =
  | { kind: 'answer'; value: string }
  | { kind: 'accept' }
  | { kind: 'cancel' }
  | { kind: 'undo' }
  | { kind: 'new-meal' }

export function promptView(prompt: ChannelPrompt): PromptView {
  return {
    promptId: prompt.id,
    question: prompt.pollTitle,
    options: prompt.options.map((option) => option.title),
    assumed: prompt.assumed,
  }
}

export async function expireOpenChannelPrompts(
  db: D1Database,
  userId: string,
  channel: string,
): Promise<void> {
  const now = new Date().toISOString()
  await db.prepare(
    `UPDATE channel_prompts SET status='expired',updated_at=?
     WHERE user_id=? AND channel=? AND status='open'`,
  ).bind(now, userId, channel).run()
}

export function preparePromptOptions(values: string[]): ChannelPromptOption[] {
  const used = new Set<string>()
  return values.map((raw, index) => {
    const value = raw.trim()
    const fallback = `Option ${index + 1}`
    const base = truncate(value || fallback, OPTION_TITLE_LIMIT)
    let title = base
    let suffix = 2
    while (used.has(title.toLocaleLowerCase())) {
      const ending = ` (${suffix})`
      title = `${truncate(base, OPTION_TITLE_LIMIT - [...ending].length)}${ending}`
      suffix += 1
    }
    used.add(title.toLocaleLowerCase())
    return { title, value: value || fallback }
  })
}

export function classifyPromptReply(text: string, prompt: ChannelPrompt): PromptReply {
  const normalized = normalize(text)
  if (['looks good', 'looks right', 'correct', 'yes'].includes(normalized)) return { kind: 'accept' }
  if (['cancel', 'dismiss', 'never mind', 'nevermind'].includes(normalized)) return { kind: 'cancel' }
  if (['undo', 'delete it', 'remove it'].includes(normalized)) return { kind: 'undo' }

  const ordinal = /^(?:option\s*)?([1-4])$/.exec(normalized)
  if (ordinal) {
    const index = Number(ordinal[1]) - 1
    const option = prompt.options[index]
    if (option) return { kind: 'answer', value: option.value }
  }

  const option = prompt.options.find((candidate) =>
    normalize(candidate.title) === normalized || normalize(candidate.value) === normalized,
  )
  return option ? { kind: 'answer', value: option.value } : { kind: 'new-meal' }
}

export function resolvePollAnswer(prompt: ChannelPrompt, optionTitle: string): string {
  const option = prompt.options.find((candidate) => normalize(candidate.title) === normalize(optionTitle))
  return option?.value ?? optionTitle.trim()
}

export async function createChannelPrompt(
  db: D1Database,
  input: {
    userId: string
    channel: string
    sourceMessageId: string
    targetMealId: string
    question: MealQuestion
  },
): Promise<ChannelPrompt> {
  const existing = await getChannelPromptBySource(db, input.userId, input.channel, input.sourceMessageId)
  if (existing) return existing

  const id = crypto.randomUUID()
  const now = new Date()
  const createdAt = now.toISOString()
  const expiresAt = new Date(now.getTime() + PROMPT_TTL_MS).toISOString()
  const options = preparePromptOptions(input.question.options)
  const pollTitle = truncate(input.question.question.trim(), POLL_TITLE_LIMIT)

  await db.batch([
    db.prepare(
      `UPDATE channel_prompts SET status='expired',updated_at=?
       WHERE user_id=? AND channel=? AND status='open'`,
    ).bind(createdAt, input.userId, input.channel),
    db.prepare(
      `INSERT OR IGNORE INTO channel_prompts
        (id,user_id,channel,source_message_id,target_meal_id,question_id,question_text,poll_title,
         options_json,assumed,poll_guid,status,created_at,updated_at,expires_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,NULL,'open',?,?,?)`,
    ).bind(
      id,
      input.userId,
      input.channel,
      input.sourceMessageId,
      input.targetMealId,
      input.question.id,
      input.question.question.trim(),
      pollTitle,
      JSON.stringify(options),
      input.question.assumed.trim(),
      createdAt,
      createdAt,
      expiresAt,
    ),
  ])

  const prompt = await getChannelPromptBySource(db, input.userId, input.channel, input.sourceMessageId)
  if (!prompt) throw new Error('Channel prompt was not created')
  return prompt
}

export async function getActiveChannelPrompt(
  db: D1Database,
  userId: string,
  channel: string,
): Promise<ChannelPrompt | null> {
  const now = new Date().toISOString()
  await db.prepare(
    `UPDATE channel_prompts SET status='expired',updated_at=?
     WHERE user_id=? AND channel=? AND status='open' AND expires_at<=?`,
  ).bind(now, userId, channel, now).run()
  const row = await db.prepare(
    `SELECT * FROM channel_prompts
     WHERE user_id=? AND channel=? AND status='open' AND expires_at>?
     ORDER BY created_at DESC LIMIT 1`,
  ).bind(userId, channel, now).first<Record<string, unknown>>()
  return row ? promptRow(row) : null
}

export async function registerChannelPoll(
  db: D1Database,
  userId: string,
  promptId: string,
  pollGuid: string,
): Promise<boolean> {
  const result = await db.prepare(
    `UPDATE channel_prompts SET poll_guid=?,updated_at=?
     WHERE id=? AND user_id=? AND status='open' AND expires_at>?`,
  ).bind(pollGuid, new Date().toISOString(), promptId, userId, new Date().toISOString()).run()
  return Number(result.meta.changes ?? 0) === 1
}

export async function claimChannelPrompt(
  db: D1Database,
  promptId: string,
  userId: string,
): Promise<boolean> {
  const now = new Date().toISOString()
  const result = await db.prepare(
    `UPDATE channel_prompts SET status='processing',updated_at=?
     WHERE id=? AND user_id=? AND status='open' AND expires_at>?`,
  ).bind(now, promptId, userId, now).run()
  return Number(result.meta.changes ?? 0) === 1
}

export async function claimChannelPollVote(
  db: D1Database,
  userId: string,
  channel: string,
  voteMessageId: string,
  optionTitle: string,
): Promise<{ prompt: ChannelPrompt; value: string } | null> {
  const now = new Date().toISOString()
  const row = await db.prepare(
    `SELECT * FROM channel_prompts
     WHERE user_id=? AND channel=? AND status='open' AND expires_at>?
       AND poll_guid IS NOT NULL
       AND (?=poll_guid OR ? LIKE poll_guid || ':%')
     ORDER BY created_at DESC LIMIT 1`,
  ).bind(userId, channel, now, voteMessageId, voteMessageId).first<Record<string, unknown>>()
  if (!row) return null
  const prompt = promptRow(row)
  const value = resolvePollAnswer(prompt, optionTitle)
  if (!value || !(await claimChannelPrompt(db, prompt.id, userId))) return null
  return { prompt, value }
}

export async function finishChannelPrompt(
  db: D1Database,
  promptId: string,
  userId: string,
  status: Extract<ChannelPromptStatus, 'answered' | 'accepted' | 'cancelled'>,
  answer?: string,
): Promise<void> {
  const now = new Date().toISOString()
  await db.prepare(
    `UPDATE channel_prompts SET status=?,answer=?,error=NULL,updated_at=?,answered_at=?
     WHERE id=? AND user_id=? AND status='processing'`,
  ).bind(status, answer ?? null, now, now, promptId, userId).run()
}

export async function reopenChannelPrompt(
  db: D1Database,
  promptId: string,
  userId: string,
  error: string,
): Promise<void> {
  const now = new Date().toISOString()
  await db.prepare(
    `UPDATE channel_prompts
     SET status=CASE WHEN expires_at>? THEN 'open' ELSE 'failed' END,error=?,updated_at=?
     WHERE id=? AND user_id=? AND status='processing'`,
  ).bind(now, error, now, promptId, userId).run()
}

export async function getChannelPromptBySource(
  db: D1Database,
  userId: string,
  channel: string,
  sourceMessageId: string,
): Promise<ChannelPrompt | null> {
  const row = await db.prepare(
    'SELECT * FROM channel_prompts WHERE user_id=? AND channel=? AND source_message_id=?',
  ).bind(userId, channel, sourceMessageId).first<Record<string, unknown>>()
  return row ? promptRow(row) : null
}

function promptRow(row: Record<string, unknown>): ChannelPrompt {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    channel: String(row.channel),
    sourceMessageId: String(row.source_message_id),
    targetMealId: String(row.target_meal_id),
    questionId: String(row.question_id),
    question: String(row.question_text),
    pollTitle: String(row.poll_title),
    options: parseOptions(row.options_json),
    assumed: String(row.assumed),
    pollGuid: row.poll_guid == null ? null : String(row.poll_guid),
    status: String(row.status) as ChannelPromptStatus,
    expiresAt: String(row.expires_at),
  }
}

function parseOptions(value: unknown): ChannelPromptOption[] {
  try {
    const parsed = JSON.parse(String(value)) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.flatMap((item) => {
      if (!item || typeof item !== 'object') return []
      const record = item as Record<string, unknown>
      return typeof record.title === 'string' && typeof record.value === 'string'
        ? [{ title: record.title, value: record.value }]
        : []
    })
  } catch {
    return []
  }
}

function truncate(value: string, limit: number): string {
  const characters = [...value]
  return characters.length <= limit ? value : characters.slice(0, Math.max(1, limit - 1)).join('').trimEnd() + '…'
}

function normalize(value: string): string {
  return value.trim().toLocaleLowerCase().replace(/\s+/g, ' ')
}
