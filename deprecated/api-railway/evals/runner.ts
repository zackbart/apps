/**
 * Stage-1 calorie-accuracy eval runner.
 *
 * Two modes:
 *   (default) offline / dry-run — NO network, NO credentials. Loads and
 *             validates fixtures.json; if a sibling recorded.json exists,
 *             prints the full metrics report. Otherwise prints the fixture
 *             inventory + a difficulty histogram. Always exits 0 on success.
 *
 *   --live    opt-in. Reads EATER_API_URL (default http://localhost:3001) and
 *             a bearer token from EVAL_AUTH_TOKEN. For each fixture, fetches its
 *             external imageUrl (if any) to base64, POSTs to /meals/analyze,
 *             records the estimate to recorded.json, then prints metrics.
 *             If creds/URL are missing it prints guidance and exits non-zero
 *             WITHOUT making any calls. No secrets are hardcoded.
 *
 * Run with:  node --import tsx evals/runner.ts            (offline)
 *            node --import tsx evals/runner.ts --live      (live)
 */

import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { summarize, type Confidence, type EvalRecord, type Nutrients } from './metrics.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const FIXTURES_PATH = join(HERE, 'fixtures.json')
const RECORDED_PATH = process.env['EVAL_OUTPUT_PATH']
  ? join(process.cwd(), process.env['EVAL_OUTPUT_PATH'])
  : join(HERE, 'recorded.json')

const DIFFICULTIES = ['easy', 'medium', 'hard'] as const
type Difficulty = (typeof DIFFICULTIES)[number]

type Fixture = {
  id: string
  description: string
  imageUrl: string | null
  source: string
  groundTruth: Nutrients
  difficulty: Difficulty
  notes: string
}

/** A row of recorded.json: the estimate the pipeline produced for a fixture. */
type RecordedResult = {
  fixtureId: string
  estimate: Nutrients
  confidence: Confidence
}

// ---------------------------------------------------------------------------
// Fixture loading + validation
// ---------------------------------------------------------------------------

function isNutrients(v: unknown): v is Nutrients {
  if (typeof v !== 'object' || v === null) return false
  const o = v as Record<string, unknown>
  return (
    typeof o['calories'] === 'number' &&
    typeof o['proteinG'] === 'number' &&
    typeof o['carbsG'] === 'number' &&
    typeof o['fatG'] === 'number'
  )
}

function validateFixture(f: unknown, index: number): Fixture {
  const where = `fixtures[${index}]`
  if (typeof f !== 'object' || f === null) throw new Error(`${where}: not an object`)
  const o = f as Record<string, unknown>

  if (typeof o['id'] !== 'string' || o['id'].length === 0) {
    throw new Error(`${where}: missing/empty 'id'`)
  }
  const id = o['id']
  if (typeof o['description'] !== 'string') throw new Error(`${id}: 'description' must be a string`)
  if (typeof o['source'] !== 'string') throw new Error(`${id}: 'source' must be a string`)
  if (typeof o['notes'] !== 'string') throw new Error(`${id}: 'notes' must be a string`)
  if (o['imageUrl'] !== null && typeof o['imageUrl'] !== 'string') {
    throw new Error(`${id}: 'imageUrl' must be a string or null`)
  }
  if (!DIFFICULTIES.includes(o['difficulty'] as Difficulty)) {
    throw new Error(`${id}: 'difficulty' must be one of ${DIFFICULTIES.join('|')}`)
  }
  if (!isNutrients(o['groundTruth'])) {
    throw new Error(`${id}: 'groundTruth' must have numeric calories/proteinG/carbsG/fatG`)
  }

  return {
    id,
    description: o['description'] as string,
    imageUrl: o['imageUrl'] as string | null,
    source: o['source'] as string,
    groundTruth: o['groundTruth'] as Nutrients,
    difficulty: o['difficulty'] as Difficulty,
    notes: o['notes'] as string,
  }
}

async function loadFixtures(): Promise<Fixture[]> {
  let raw: string
  try {
    raw = await readFile(FIXTURES_PATH, 'utf8')
  } catch {
    throw new Error(`Could not read fixtures.json at ${FIXTURES_PATH}`)
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (e) {
    throw new Error(`fixtures.json is not valid JSON: ${(e as Error).message}`)
  }
  const list = (parsed as { fixtures?: unknown }).fixtures
  if (!Array.isArray(list)) throw new Error("fixtures.json must have a 'fixtures' array")

  const fixtures = list.map((f, i) => validateFixture(f, i))

  const seen = new Set<string>()
  for (const f of fixtures) {
    if (seen.has(f.id)) throw new Error(`Duplicate fixture id: ${f.id}`)
    seen.add(f.id)
  }
  return fixtures
}

async function loadRecorded(): Promise<RecordedResult[] | null> {
  let raw: string
  try {
    raw = await readFile(RECORDED_PATH, 'utf8')
  } catch {
    return null
  }
  const parsed = JSON.parse(raw)
  if (!Array.isArray(parsed)) throw new Error("recorded.json must be a JSON array")
  return parsed as RecordedResult[]
}

// ---------------------------------------------------------------------------
// Reporting
// ---------------------------------------------------------------------------

function pad(s: string, n: number): string {
  return s.length >= n ? s : s + ' '.repeat(n - s.length)
}

function fmtNum(v: number | null, digits = 1): string {
  return v === null ? '—' : v.toFixed(digits)
}

function fmtPct(v: number | null): string {
  return v === null ? '—' : `${(v * 100).toFixed(1)}%`
}

function printInventory(fixtures: Fixture[]): void {
  const hist: Record<Difficulty, number> = { easy: 0, medium: 0, hard: 0 }
  let withImage = 0
  for (const f of fixtures) {
    hist[f.difficulty]++
    if (f.imageUrl) withImage++
  }

  console.log(`\nFixture inventory (${fixtures.length} total)`)
  console.log('─'.repeat(60))
  console.log('Difficulty histogram:')
  for (const d of DIFFICULTIES) {
    const count = hist[d]
    console.log(`  ${pad(d, 8)} ${pad(String(count), 3)} ${'█'.repeat(count)}`)
  }
  console.log(`\nImages: ${withImage} with external imageUrl, ${fixtures.length - withImage} text-only`)
  console.log('\nFixtures:')
  for (const f of fixtures) {
    console.log(
      `  [${f.difficulty[0]!.toUpperCase()}] ${pad(f.id, 36)} ${String(f.groundTruth.calories).padStart(4)} kcal  (${f.source})`,
    )
  }
  console.log('\nNo recorded.json found — run with --live to generate estimates, then re-run for metrics.\n')
}

function printReport(records: EvalRecord[]): void {
  const s = summarize(records)

  console.log(`\nMetrics report (${s.total} meals)`)
  console.log('─'.repeat(60))

  console.log('Per-nutrient error:')
  console.log(`  ${pad('nutrient', 10)} ${pad('MAE', 10)} ${pad('MAPE', 10)} note`)
  const rows: Array<[string, typeof s.perNutrient.calories, string]> = [
    ['calories', s.perNutrient.calories, 'kcal'],
    ['protein', s.perNutrient.proteinG, 'g'],
    ['carbs', s.perNutrient.carbsG, 'g'],
    ['fat', s.perNutrient.fatG, 'g'],
  ]
  for (const [label, stat, unit] of rows) {
    const excl = stat.mape.excludedZeroTruth > 0 ? ` (${stat.mape.excludedZeroTruth} zero-truth excl.)` : ''
    console.log(
      `  ${pad(label, 10)} ${pad(`${fmtNum(stat.mae)} ${unit}`, 10)} ${pad(`${fmtNum(stat.mape.value)}%`, 10)}${excl}`,
    )
  }

  console.log('\nCalories within tolerance:')
  console.log(`  within ±10%: ${fmtPct(s.caloriesWithin10Pct)}`)
  console.log(`  within ±20%: ${fmtPct(s.caloriesWithin20Pct)}`)

  console.log('\nConfidence calibration (calories):')
  console.log(`  ${pad('confidence', 10)} ${pad('n', 4)} ${pad('MAE', 9)} ${pad('MAPE', 9)} ${pad('±10%', 8)} ${pad('±20%', 8)}`)
  for (const b of s.calibration) {
    console.log(
      `  ${pad(b.confidence, 10)} ${pad(String(b.count), 4)} ${pad(fmtNum(b.calorieMae), 9)} ${pad(`${fmtNum(b.calorieMape.value)}%`, 9)} ${pad(fmtPct(b.pctWithin10), 8)} ${pad(fmtPct(b.pctWithin20), 8)}`,
    )
  }
  console.log('')
}

/** Join recorded estimates to fixture ground truth into EvalRecords. */
function buildRecords(fixtures: Fixture[], recorded: RecordedResult[]): EvalRecord[] {
  const byId = new Map(fixtures.map((f) => [f.id, f]))
  const records: EvalRecord[] = []
  for (const r of recorded) {
    const fixture = byId.get(r.fixtureId)
    if (!fixture) {
      console.warn(`  warning: recorded result for unknown fixture '${r.fixtureId}' — skipping`)
      continue
    }
    records.push({
      fixtureId: r.fixtureId,
      estimate: r.estimate,
      groundTruth: fixture.groundTruth,
      confidence: r.confidence,
    })
  }
  return records
}

// ---------------------------------------------------------------------------
// Offline mode
// ---------------------------------------------------------------------------

async function runOffline(): Promise<number> {
  const fixtures = await loadFixtures()
  console.log(`Validated ${fixtures.length} fixtures (shape OK).`)

  const recorded = await loadRecorded()
  if (!recorded) {
    printInventory(fixtures)
    return 0
  }

  console.log(`Loaded ${recorded.length} recorded results from ${RECORDED_PATH}.`)
  const records = buildRecords(fixtures, recorded)
  if (records.length === 0) {
    console.log('No recorded results matched a fixture — nothing to report.')
    return 0
  }
  printReport(records)
  return 0
}

// ---------------------------------------------------------------------------
// Live mode
// ---------------------------------------------------------------------------

type AnalyzeResponseShape = {
  calories?: number
  proteinG?: number
  carbsG?: number
  fatG?: number
  confidence?: Confidence
}

const RETRYABLE_STATUSES = new Set([429, 500, 502, 503, 504])

async function analyzeWithRetry(apiUrl: string, token: string, body: Record<string, unknown>): Promise<Response> {
  let response: Response | undefined
  for (let attempt = 0; attempt < 3; attempt++) {
    response = await fetch(`${apiUrl}/meals/analyze`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(body),
    })
    if (!RETRYABLE_STATUSES.has(response.status) || attempt === 2) return response
    await new Promise((resolve) => setTimeout(resolve, 1000 * 2 ** attempt))
  }
  return response!
}

function mimeFromUrl(url: string): string {
  const lower = url.split('?')[0]!.toLowerCase()
  if (lower.endsWith('.png')) return 'image/png'
  if (lower.endsWith('.webp')) return 'image/webp'
  if (lower.endsWith('.gif')) return 'image/gif'
  return 'image/jpeg'
}

async function fetchImageBase64(url: string): Promise<{ imageBase64: string; mimeType: string }> {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`image fetch ${res.status} ${res.statusText}`)
  const buf = Buffer.from(await res.arrayBuffer())
  const ct = res.headers.get('content-type')
  const mimeType = ct && ct.startsWith('image/') ? ct.split(';')[0]!.trim() : mimeFromUrl(url)
  return { imageBase64: buf.toString('base64'), mimeType }
}

async function runLive(): Promise<number> {
  const apiUrl = (process.env['EATER_API_URL'] ?? 'http://localhost:3001').replace(/\/$/, '')
  const token = process.env['EVAL_AUTH_TOKEN']

  if (!token) {
    console.error('\nLive mode requires a bearer token.')
    console.error('  Set EVAL_AUTH_TOKEN to a valid Firebase ID token for a test user.')
    console.error('  Optionally set EATER_API_URL (default http://localhost:3001).')
    console.error('  No API calls were made.\n')
    return 1
  }

  const allFixtures = await loadFixtures()
  const start = Number.parseInt(process.env['EVAL_START_INDEX'] ?? '0', 10)
  const limit = Number.parseInt(process.env['EVAL_LIMIT'] ?? String(allFixtures.length), 10)
  if (!Number.isInteger(start) || start < 0 || !Number.isInteger(limit) || limit < 1) {
    throw new Error('EVAL_START_INDEX must be >= 0 and EVAL_LIMIT must be >= 1')
  }
  const fixtures = allFixtures.slice(start, start + limit)
  console.log(`Live mode: POSTing ${fixtures.length} fixtures (${start}..${start + fixtures.length - 1}) to ${apiUrl}/meals/analyze\n`)

  const recorded: RecordedResult[] = []
  for (const f of fixtures) {
    process.stdout.write(`  ${pad(f.id, 38)} `)
    try {
      let imageBase64: string | undefined
      let mimeType: string | undefined
      if (f.imageUrl) {
        const img = await fetchImageBase64(f.imageUrl)
        imageBase64 = img.imageBase64
        mimeType = img.mimeType
      }

      const res = await analyzeWithRetry(apiUrl, token, {
        imageBase64,
        mimeType,
        description: f.description,
      })

      if (!res.ok) {
        const text = await res.text().catch(() => '')
        console.log(`HTTP ${res.status} — skipped (${text.slice(0, 80)})`)
        continue
      }

      const data = (await res.json()) as AnalyzeResponseShape
      const estimate: Nutrients = {
        calories: Math.round(data.calories ?? 0),
        proteinG: Math.round(data.proteinG ?? 0),
        carbsG: Math.round(data.carbsG ?? 0),
        fatG: Math.round(data.fatG ?? 0),
      }
      recorded.push({
        fixtureId: f.id,
        estimate,
        confidence: data.confidence ?? 'medium',
      })
      console.log(`${String(estimate.calories).padStart(4)} kcal (${data.confidence ?? 'medium'})`)
    } catch (e) {
      console.log(`error — skipped (${(e as Error).message})`)
    }
  }

  await writeFile(RECORDED_PATH, JSON.stringify(recorded, null, 2) + '\n', 'utf8')
  console.log(`\nWrote ${recorded.length} results to ${RECORDED_PATH}.`)

  if (recorded.length === 0) {
    console.log('No successful analyses — nothing to report.')
    return recorded.length === fixtures.length ? 0 : 1
  }
  const records = buildRecords(allFixtures, recorded)
  printReport(records)
  return 0
}

// ---------------------------------------------------------------------------
// Entry
// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  const live = process.argv.includes('--live')
  const code = live ? await runLive() : await runOffline()
  process.exit(code)
}

main().catch((e) => {
  console.error(`\nFatal: ${(e as Error).message}`)
  process.exit(1)
})
