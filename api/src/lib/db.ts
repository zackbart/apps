import { initializeApp, getApps, cert, type App } from 'firebase-admin/app'
import { getFirestore, type Firestore } from 'firebase-admin/firestore'

let app: App
let db: Firestore

export function getDb(): Firestore {
  if (db) return db

  if (getApps().length === 0) {
    const serviceAccountKey = process.env['FIREBASE_SERVICE_ACCOUNT_KEY']
    const projectId = process.env['FIREBASE_PROJECT_ID']

    if (serviceAccountKey) {
      app = initializeApp({ credential: cert(JSON.parse(serviceAccountKey)) })
    } else if (projectId) {
      app = initializeApp({ projectId })
    } else {
      throw new Error('Set FIREBASE_SERVICE_ACCOUNT_KEY or FIREBASE_PROJECT_ID')
    }
  } else {
    app = getApps()[0]!
  }

  db = getFirestore(app)
  // @hono/mcp's DCR handler passes `client_secret: undefined` and
  // `client_secret_expires_at: undefined` for public clients. Firestore
  // rejects undefined values by default; ignoring them lets registration
  // write through unchanged.
  db.settings({ ignoreUndefinedProperties: true })
  return db
}
