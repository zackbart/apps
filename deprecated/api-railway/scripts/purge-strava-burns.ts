/**
 * purge-strava-burns.ts
 *
 * DESTRUCTIVE — this script permanently deletes Firestore documents.
 * Firebase Spark plan has NO point-in-time recovery. Once deleted, these
 * documents are GONE.
 *
 * REQUIRED: Take a full Firestore export BEFORE running with --execute:
 *   gcloud firestore export gs://<your-bucket>/backups/pre-strava-purge-$(date +%Y%m%d)
 *
 * Usage (dry run — safe, no writes):
 *   cd api && npx tsx scripts/purge-strava-burns.ts
 *
 * Usage (execute — DELETES all burns where source == 'strava'):
 *   cd api && npx tsx scripts/purge-strava-burns.ts --execute
 *   # or:
 *   EXECUTE=1 cd api && npx tsx scripts/purge-strava-burns.ts
 */

import { initializeApp, getApps, cert } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'

// ---------------------------------------------------------------------------
// Firebase init — mirrors api/src/lib/db.ts exactly
// ---------------------------------------------------------------------------
function initFirebase() {
  if (getApps().length === 0) {
    const serviceAccountKey = process.env['FIREBASE_SERVICE_ACCOUNT_KEY']
    const projectId = process.env['FIREBASE_PROJECT_ID']

    if (serviceAccountKey) {
      initializeApp({ credential: cert(JSON.parse(serviceAccountKey) as object) })
    } else if (projectId) {
      initializeApp({ projectId })
    } else {
      throw new Error('Set FIREBASE_SERVICE_ACCOUNT_KEY or FIREBASE_PROJECT_ID')
    }
  }
  return getFirestore()
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------
const BATCH_SIZE = 500 // Firestore max ops per batch

async function main() {
  const args = process.argv.slice(2)
  const execute =
    args.includes('--execute') || process.env['EXECUTE'] === '1'

  const db = initFirebase()

  console.log('Querying burns where source == "strava"...')
  const snapshot = await db
    .collection('burns')
    .where('source', '==', 'strava')
    .get()

  const docs = snapshot.docs
  const total = docs.length

  if (total === 0) {
    console.log('No strava burns found. Nothing to do.')
    process.exit(0)
  }

  // Always print count + sample IDs
  console.log(`\nFound ${total} strava burn document(s).`)
  const sampleCount = Math.min(10, total)
  console.log(`\nSample doc IDs (first ${sampleCount}):`)
  for (let i = 0; i < sampleCount; i++) {
    const doc = docs[i]!
    const data = doc.data()
    console.log(
      `  ${doc.id}  userId=${data['userId'] ?? '(unknown)'}  activityName=${data['activityName'] ?? '(unknown)'}  createdAt=${data['createdAt'] ?? '(unknown)'}`,
    )
  }

  if (!execute) {
    console.log(
      `\nDRY RUN — ${total} document(s) WOULD be deleted.`,
    )
    console.log(
      'Re-run with --execute (or EXECUTE=1) to permanently delete them.',
    )
    console.log(
      'REMINDER: export your Firestore data first:\n' +
        '  gcloud firestore export gs://<your-bucket>/backups/pre-strava-purge-$(date +%Y%m%d)',
    )
    process.exit(0)
  }

  // -------------------------------------------------------------------------
  // Execute path: delete in batches of up to BATCH_SIZE
  // -------------------------------------------------------------------------
  console.log(`\nEXECUTING — deleting ${total} strava burn document(s) in batches of ${BATCH_SIZE}...`)

  let deleted = 0
  let batchNum = 0

  for (let i = 0; i < docs.length; i += BATCH_SIZE) {
    batchNum++
    const chunk = docs.slice(i, i + BATCH_SIZE)
    const batch = db.batch()

    for (const doc of chunk) {
      batch.delete(doc.ref)
    }

    await batch.commit()
    deleted += chunk.length
    console.log(`  Batch ${batchNum}: deleted ${chunk.length} docs (${deleted}/${total} total)`)
  }

  console.log(`\nDone. Deleted ${deleted} strava burn document(s).`)
}

main().catch((err) => {
  console.error('Fatal error:', err)
  process.exit(1)
})
