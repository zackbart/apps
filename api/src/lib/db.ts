import { initializeApp, getApps, cert, type App } from 'firebase-admin/app'
import {
  getFirestore,
  type DocumentReference,
  type DocumentSnapshot,
  type Firestore,
  type Transaction,
} from 'firebase-admin/firestore'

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

// firebase-admin's REST transport (enabled via preferRest: true) throws
// `Error: Did not receive document for "..."` when a single-doc get hits a
// missing document. The gRPC transport returns a snapshot with
// `.exists === false` instead. These wrappers restore the gRPC shape so the
// rest of the codebase's `if (!snap.exists) ...` pattern keeps working
// unchanged. Use for any `.doc(id).get()` / `tx.get(ref)` where the doc is
// allowed to be missing.
function isMissingDocError(err: unknown): boolean {
  return err instanceof Error && /^Did not receive document for /.test(err.message)
}

function missingSnapshot<T>(ref: DocumentReference<T>): DocumentSnapshot<T> {
  // DocumentSnapshot has a private constructor, so we fabricate just the
  // surface area callers actually use (.exists, .id, .ref, .data()) and cast.
  return {
    exists: false,
    id: ref.id,
    ref,
    data: () => undefined,
    get: () => undefined,
    isEqual: () => false,
    createTime: undefined,
    updateTime: undefined,
    readTime: undefined,
  } as unknown as DocumentSnapshot<T>
}

export async function safeDocGet<T = FirebaseFirestore.DocumentData>(
  ref: DocumentReference<T>,
): Promise<DocumentSnapshot<T>> {
  try {
    return await ref.get()
  } catch (err) {
    if (isMissingDocError(err)) return missingSnapshot(ref)
    throw err
  }
}

export async function safeTxGet<T = FirebaseFirestore.DocumentData>(
  tx: Transaction,
  ref: DocumentReference<T>,
): Promise<DocumentSnapshot<T>> {
  try {
    return await tx.get(ref)
  } catch (err) {
    if (isMissingDocError(err)) return missingSnapshot(ref)
    throw err
  }
}
