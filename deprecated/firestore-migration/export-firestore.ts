import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { applicationDefault, initializeApp } from 'firebase-admin/app'
import { DocumentReference, GeoPoint, Timestamp, getFirestore } from 'firebase-admin/firestore'

if (!process.env.GOOGLE_APPLICATION_CREDENTIALS) {
  throw new Error('Set GOOGLE_APPLICATION_CREDENTIALS to the Firebase service-account JSON path')
}

initializeApp({ credential: applicationDefault() })
const db = getFirestore()
const collections = await db.listCollections()
const exportedAt = new Date().toISOString()
const output: { exportedAt: string; projectId: string; collections: Record<string, Array<{ id: string; data: unknown }>> } = {
  exportedAt,
  projectId: process.env.GCLOUD_PROJECT ?? process.env.GOOGLE_CLOUD_PROJECT ?? 'eater-748cb',
  collections: {},
}

function serializable(value: unknown): unknown {
  if (value instanceof Timestamp) return value.toDate().toISOString()
  if (value instanceof GeoPoint) return { latitude: value.latitude, longitude: value.longitude }
  if (value instanceof DocumentReference) return value.path
  if (value instanceof Uint8Array) return Buffer.from(value).toString('base64')
  if (Array.isArray(value)) return value.map(serializable)
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, item]) => [key, serializable(item)]))
  }
  return value
}

for (const collection of collections.sort((a, b) => a.id.localeCompare(b.id))) {
  const snapshot = await collection.get()
  output.collections[collection.id] = snapshot.docs.map((document) => ({ id: document.id, data: serializable(document.data()) }))
  console.log(`${collection.id}: ${snapshot.size}`)
}

const here = dirname(fileURLToPath(import.meta.url))
const destination = resolve(here, '../.data/firestore-export.json')
await mkdir(dirname(destination), { recursive: true })
await writeFile(destination, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
console.log(`Exported ${Object.values(output.collections).reduce((total, documents) => total + documents.length, 0)} documents to ${destination}`)
