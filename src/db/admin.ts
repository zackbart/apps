import { initializeApp, getApps, cert, type App } from 'firebase-admin/app'
import { getFirestore, type Firestore } from 'firebase-admin/firestore'

let app: App
let adminDb: Firestore

function getAdminDb(): Firestore {
  if (adminDb) return adminDb

  if (getApps().length === 0) {
    const projectId = process.env['VITE_FIREBASE_PROJECT_ID']
    const serviceAccountKey = process.env['FIREBASE_SERVICE_ACCOUNT_KEY']

    if (serviceAccountKey) {
      const serviceAccount = JSON.parse(serviceAccountKey)
      app = initializeApp({ credential: cert(serviceAccount) })
    } else if (projectId) {
      // Fallback for environments with default credentials (GCP)
      // or local dev with GOOGLE_APPLICATION_CREDENTIALS set
      app = initializeApp({ projectId })
    } else {
      throw new Error(
        'Firebase Admin: set FIREBASE_SERVICE_ACCOUNT_KEY or VITE_FIREBASE_PROJECT_ID',
      )
    }
  } else {
    app = getApps()[0]!
  }

  adminDb = getFirestore(app)
  return adminDb
}

export { getAdminDb }
