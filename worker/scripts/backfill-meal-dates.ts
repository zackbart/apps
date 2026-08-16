// Regenerates timezone-correct meals.consumed_date values. Migration 0005
// backfills consumed_date with the UTC day (SQLite cannot do IANA timezone
// math); this script recomputes each meal's local day with Intl and writes
// .data/backfill-meal-dates.sql containing only the rows that change.
//
// Usage:
//   npx tsx scripts/backfill-meal-dates.ts [--local|--remote] [--tz America/New_York]
//   then apply: npx wrangler d1 execute DB [--local|--remote] --file=.data/backfill-meal-dates.sql
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'

const args = process.argv.slice(2)
const target = args.includes('--remote') ? '--remote' : '--local'
const tzIndex = args.indexOf('--tz')
const timezone = tzIndex >= 0 ? args[tzIndex + 1] : 'America/New_York'
if (!timezone) throw new Error('Missing value for --tz')

const raw = execFileSync('npx', [
  'wrangler', 'd1', 'execute', 'DB', target, '--json',
  '--command', 'SELECT id, consumed_at, consumed_date FROM meals',
], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
const parsed = JSON.parse(raw) as Array<{ results: Array<{ id: string; consumed_at: string; consumed_date: string }> }>
const rows = parsed[0]?.results ?? []

const updates: string[] = []
for (const row of rows) {
  const local = new Date(row.consumed_at).toLocaleDateString('en-CA', { timeZone: timezone })
  if (local !== row.consumed_date) {
    updates.push(`UPDATE meals SET consumed_date='${local}' WHERE id='${row.id.replaceAll("'", "''")}';`)
  }
}

mkdirSync('.data', { recursive: true })
writeFileSync('.data/backfill-meal-dates.sql', updates.join('\n') + '\n')
console.log(`${rows.length} meals checked, ${updates.length} need a date fix (${timezone}).`)
console.log(`Wrote .data/backfill-meal-dates.sql — apply with:`)
console.log(`  npx wrangler d1 execute DB ${target} --file=.data/backfill-meal-dates.sql`)
