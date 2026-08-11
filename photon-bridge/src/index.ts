import sharp from 'sharp'
import decodeHeic from 'heic-decode'
import { poll, Spectrum, type Message, type Space } from '@spectrum-ts/core'
import { imessage } from '@spectrum-ts/imessage'

const projectId = required('SPECTRUM_PROJECT_ID')
const projectSecret = required('SPECTRUM_PROJECT_SECRET')
const allowedSender = required('PHOTON_ALLOWED_SENDER')
const bridgeSecret = required('PHOTON_BRIDGE_SECRET')
const workerUrl = (process.env.EATER_WORKER_URL ?? 'https://eater.onemany.workers.dev').replace(/\/$/, '')

type Prompt = {
  promptId: string
  question: string
  options: string[]
  assumed: string
}

type WorkerResult = {
  status: string
  saved?: boolean
  mealId?: string
  name?: string
  calories?: number
  prompt?: Prompt
  error?: string
}

const app = await Spectrum({
  projectId,
  projectSecret,
  providers: [imessage.config()],
  options: { flattenGroups: true, logLevel: 'warn' },
})

console.log('Eater Photon transport is listening.')

for await (const [space, message] of app.messages) {
  if (message.direction !== 'inbound' || message.sender?.id !== allowedSender) continue
  const content = message.content

  if (content.type === 'poll_option') {
    if (!content.selected) continue
    try {
      await forwardPollVote(message, content.option.title)
      const result = await waitForResult(message.id)
      if (result.status === 'updated') {
        await space.send(`Updated ${result.name ?? 'meal'}: ${result.calories ?? 0} kcal.`)
      } else if (result.status === 'failed') {
        await space.send('I could not apply that change. You can pick another option or edit the meal in Eater.')
      }
    } catch (error) {
      console.error('Photon poll confirmation failed:', error instanceof Error ? error.message : error)
    }
    continue
  }

  if (content.type === 'text') {
    try {
      const result = await waitForResult(message.id)
      if (result.status === 'saved') {
        await sendMealConfirmation(space, message, result)
      } else if (result.status === 'updated') {
        await message.reply(`Updated ${result.name ?? 'meal'}: ${result.calories ?? 0} kcal.`)
      } else if (result.status === 'accepted') {
        await message.reply('Kept it as logged.')
      } else if (result.status === 'cancelled') {
        await message.reply('Dismissed the question. The meal is still logged.')
      } else if (result.status === 'undone') {
        await message.reply('Removed that meal.')
      } else if (result.status !== 'ignored') {
        await message.reply('I could not log that meal. Try a more specific description.')
      }
    } catch (error) {
      console.error('Photon text confirmation failed:', error instanceof Error ? error.message : error)
    }
    continue
  }
  if (content.type !== 'attachment' || !content.mimeType.startsWith('image/')) continue

  try {
    const source = await content.read()
    const image = await preparePhoto(source, content.mimeType, content.name)
    if (image.byteLength > 4 * 1024 * 1024) throw new Error('Photo remains larger than 4 MB after conversion')

    const response = await fetch(`${workerUrl}/webhooks/photon/attachment`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${bridgeSecret}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        messageId: message.id,
        sender: message.sender.id,
        imageBase64: image.toString('base64'),
        mimeType: 'image/jpeg',
        timestamp: message.timestamp.toISOString(),
      }),
    })
    const result = await response.json() as WorkerResult
    if (!response.ok || !result.saved) throw new Error(result.error ?? `Worker returned ${response.status}`)
    await sendMealConfirmation(space, message, result)
  } catch (error) {
    console.error('Photon photo failed:', error instanceof Error ? error.message : error)
    await message.reply('I could not log that photo. Try another image or send a text description.')
  }
}

async function forwardPollVote(message: Message, optionTitle: string): Promise<void> {
  const response = await fetch(`${workerUrl}/webhooks/photon/poll-vote`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${bridgeSecret}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      messageId: message.id,
      sender: message.sender?.id,
      optionTitle,
      timestamp: message.timestamp.toISOString(),
    }),
  })
  if (!response.ok) throw new Error(`Worker rejected poll vote (${response.status})`)
}

async function preparePhoto(source: Buffer, mimeType: string, name?: string): Promise<Buffer> {
  if (source.byteLength > 25 * 1024 * 1024) throw new Error('Source photo is larger than 25 MB')
  try {
    return await compressPhoto(sharp(source, {
      // Modern iPhone HEIC files can contain more auxiliary references than
      // libheif's default safety cap. The sender and byte size are bounded;
      // retain explicit pixel and channel limits while allowing those refs.
      unlimited: true,
      limitInputPixels: 50_000_000,
      limitInputChannels: 5,
    }))
  } catch (error) {
    if (!isHeic(mimeType, name)) throw error
    console.warn('Sharp HEIC decode failed; using WASM fallback:', error instanceof Error ? error.message : error)
    const decoded = await decodeHeic({ buffer: source })
    const pixels = decoded.width * decoded.height
    if (!Number.isSafeInteger(pixels) || pixels <= 0 || pixels > 50_000_000) {
      throw new Error('Decoded HEIC dimensions are invalid or too large')
    }
    if (decoded.data.byteLength !== pixels * 4) throw new Error('Decoded HEIC pixel data is incomplete')
    return compressPhoto(sharp(decoded.data, {
      raw: { width: decoded.width, height: decoded.height, channels: 4 },
    }))
  }
}

function compressPhoto(image: ReturnType<typeof sharp>): Promise<Buffer> {
  return image
    .rotate()
    .resize({ width: 2048, height: 2048, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 84 })
    .toBuffer()
}

function isHeic(mimeType: string, name?: string): boolean {
  const normalizedMime = mimeType.toLowerCase()
  const normalizedName = name?.toLowerCase() ?? ''
  return normalizedMime === 'image/heic' || normalizedMime === 'image/heif'
    || normalizedName.endsWith('.heic') || normalizedName.endsWith('.heif')
}

async function sendMealConfirmation(space: Space, message: Message, result: WorkerResult): Promise<void> {
  const assumption = result.prompt ? ` I assumed ${result.prompt.assumed}.` : ''
  await message.reply(`Logged ${result.name ?? 'meal'}: ${result.calories ?? 0} kcal.${assumption}`)
  if (!result.prompt) return
  await sendPrompt(space, result.prompt)
}

async function sendPrompt(space: Space, promptData: Prompt): Promise<void> {
  let pollWasSent = false
  try {
    const sent = await space.send(poll(promptData.question, promptData.options))
    if (!sent) throw new Error('Spectrum did not return the poll message')
    pollWasSent = true
    await registerPoll(promptData.promptId, sent.id)
  } catch (error) {
    console.error('Photon native poll failed:', error instanceof Error ? error.message : error)
    const options = promptData.options.map((option, index) => `${index + 1}. ${option}`).join('\n')
    const question = pollWasSent ? 'The poll did not connect. Reply with a number instead.' : promptData.question
    await space.send(`${question}\n${options}\nIgnore this to keep “${promptData.assumed}.”`)
  }
}

async function registerPoll(promptId: string, pollGuid: string): Promise<void> {
  let lastStatus = 0
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const response = await fetch(`${workerUrl}/webhooks/photon/prompts/${encodeURIComponent(promptId)}/poll`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${bridgeSecret}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ pollGuid }),
    })
    if (response.ok) return
    lastStatus = response.status
    if (response.status < 500) break
    await new Promise((resolve) => setTimeout(resolve, 250 * (attempt + 1)))
  }
  throw new Error(`Worker rejected poll registration (${lastStatus})`)
}

async function waitForResult(messageId: string): Promise<WorkerResult> {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const response = await fetch(`${workerUrl}/webhooks/photon/result/${encodeURIComponent(messageId)}`, {
      headers: { authorization: `Bearer ${bridgeSecret}` },
    })
    const result = await response.json() as WorkerResult
    if (['saved', 'updated', 'accepted', 'cancelled', 'undone', 'ignored', 'failed'].includes(result.status)) return result
    await new Promise((resolve) => setTimeout(resolve, 1500))
  }
  return { status: 'timed-out' }
}

function required(name: string): string {
  const value = process.env[name]?.trim()
  if (!value) throw new Error(`${name} is required`)
  return value
}
