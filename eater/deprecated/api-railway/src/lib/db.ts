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
