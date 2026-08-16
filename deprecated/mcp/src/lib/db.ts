import { initializeApp, getApps, cert, type App } from 'firebase-admin/app'
import { getFirestore, type Firestore } from 'firebase-admin/firestore'

let app: App
let db: Firestore

// Railway unescapes `\n` sequences inside env var values into literal newlines
// before exposing them. The Firebase service account JSON contains \n inside
// the `private_key` field; once those become real newlines, JSON.parse fails
// with "Unterminated string". Try the strict parse first, then re-escape
// literal newlines inside string values as a fallback.
function parseServiceAccountKey(raw: string): Record<string, unknown> {
  try {
    return JSON.parse(raw)
  } catch {
    const fixed = raw.replace(/("(?:[^"\\]|\\.)*")/g, (s) =>
      s.replace(/\r/g, '\\r').replace(/\n/g, '\\n'),
    )
    return JSON.parse(fixed)
  }
}

export function getDb(): Firestore {
  if (db) return db

  if (getApps().length === 0) {
    const serviceAccountKey = process.env['FIREBASE_SERVICE_ACCOUNT_KEY']
    const projectId = process.env['FIREBASE_PROJECT_ID']

    if (serviceAccountKey) {
      app = initializeApp({
        credential: cert(parseServiceAccountKey(serviceAccountKey)),
      })
    } else if (projectId) {
      app = initializeApp({ projectId })
    } else {
      throw new Error('Set FIREBASE_SERVICE_ACCOUNT_KEY or FIREBASE_PROJECT_ID')
    }
  } else {
    app = getApps()[0]!
  }

  db = getFirestore(app)
  // Public OAuth clients arrive at /register without a client_secret — store
  // the doc verbatim, with undefined fields silently dropped, rather than
  // pre-filtering at every call site.
  db.settings({ ignoreUndefinedProperties: true })
  return db
}
