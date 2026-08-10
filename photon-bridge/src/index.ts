import sharp from 'sharp'
import { Spectrum } from '@spectrum-ts/core'
import { imessage } from '@spectrum-ts/imessage'

const projectId = required('SPECTRUM_PROJECT_ID')
const projectSecret = required('SPECTRUM_PROJECT_SECRET')
const allowedSender = required('PHOTON_ALLOWED_SENDER')
const bridgeSecret = required('PHOTON_BRIDGE_SECRET')
const workerUrl = (process.env.EATER_WORKER_URL ?? 'https://eater.onemany.workers.dev').replace(/\/$/, '')

const app = await Spectrum({
  projectId,
  projectSecret,
  providers: [imessage.config()],
  options: { flattenGroups: true, logLevel: 'warn' },
})

console.log('Eater Photon photo bridge is listening.')

for await (const [, message] of app.messages) {
  if (message.direction !== 'inbound' || message.sender?.id !== allowedSender) continue
  const content = message.content
  if (content.type === 'text') {
    try {
      const result = await waitForResult(message.id)
      if (result.status === 'saved') {
        await message.reply(`Logged ${result.name ?? 'meal'}: ${result.calories ?? 0} kcal.`)
      } else {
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
    const image = await sharp(source)
      .rotate()
      .resize({ width: 2048, height: 2048, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 84 })
      .toBuffer()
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
    const result = await response.json() as { saved?: boolean; name?: string; calories?: number; error?: string }
    if (!response.ok || !result.saved) throw new Error(result.error ?? `Worker returned ${response.status}`)
    await message.reply(`Logged ${result.name ?? 'meal'}: ${result.calories ?? 0} kcal.`)
  } catch (error) {
    console.error('Photon photo failed:', error instanceof Error ? error.message : error)
    await message.reply('I could not log that photo. Try another image or send a text description.')
  }
}

async function waitForResult(messageId: string): Promise<{
  status: string
  name?: string
  calories?: number
}> {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const response = await fetch(`${workerUrl}/webhooks/photon/result/${encodeURIComponent(messageId)}`, {
      headers: { authorization: `Bearer ${bridgeSecret}` },
    })
    const result = await response.json() as { status?: string; name?: string; calories?: number }
    if (result.status === 'saved' || result.status === 'failed') {
      return { status: result.status, name: result.name, calories: result.calories }
    }
    await new Promise((resolve) => setTimeout(resolve, 1500))
  }
  return { status: 'timed-out' }
}

function required(name: string): string {
  const value = process.env[name]?.trim()
  if (!value) throw new Error(`${name} is required`)
  return value
}
