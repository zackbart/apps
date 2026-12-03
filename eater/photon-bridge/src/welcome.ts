import { Spectrum } from '@spectrum-ts/core'
import { imessage } from '@spectrum-ts/imessage'

const projectId = required('SPECTRUM_PROJECT_ID')
const projectSecret = required('SPECTRUM_PROJECT_SECRET')
const recipient = required('PHOTON_ALLOWED_SENDER')

const app = await Spectrum({
  projectId,
  projectSecret,
  providers: [imessage.config()],
  options: { logLevel: 'warn' },
})

try {
  const provider = imessage(app)
  const user = await provider.user(recipient)
  const space = await provider.space.create(user)
  await space.send('Eater is ready. Send a meal description or a food photo and I will log it.')
  console.log('Eater welcome message sent.')
} finally {
  await app.stop()
}

function required(name: string): string {
  const value = process.env[name]?.trim()
  if (!value) throw new Error(`${name} is required`)
  return value
}
