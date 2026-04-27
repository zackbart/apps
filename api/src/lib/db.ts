import { initializeApp, getApps, cert, type App } from 'firebase-admin/app'
import { getFirestore, type Firestore } from 'firebase-admin/firestore'

let app: App
let db: Firestore

// Some hosting environments (Railway, in particular) unescape `\n` sequences
// in env var values into literal newlines before exposing them to the
// container. The Firebase service account JSON contains \n inside the
// `private_key` field; once those become real newlines, JSON.parse fails with
// "Unterminated string". Try the strict parse first, then re-escape literal
// newlines inside string values as a fallback.
function parseServiceAccountKey(raw: string): Record<string, unknown> {
  try {
    return JSON.parse(raw)
  } catch {
    // Re-escape unescaped CR/LF chars inside JSON string literals.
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
  // ignoreUndefinedProperties: @hono/mcp's DCR handler passes
  //   `client_secret: undefined` and `client_secret_expires_at: undefined`
  //   for public clients. Firestore rejects undefined values by default.
  // preferRest: Railway's outbound networking is unreliable for the gRPC/HTTP-2
  //   that the Firestore Admin SDK uses by default — connections to
  //   firestore.googleapis.com hit ECONNREFUSED and the 600s default timeout
  //   before failing. REST over HTTP/1.1 uses the same network paths that
  //   already work for every other outbound call.
  db.settings({ ignoreUndefinedProperties: true, preferRest: true })
  return db
}
