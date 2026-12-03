import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

// calories.ts is intentionally duplicated byte-for-byte in api/ and mcp/ (the two
// services have no shared package). The budget math MUST stay identical or /today
// and the MCP summary would report different numbers for the same user. This test
// fails loudly if the copies drift — apply every calories.ts change to BOTH files.
test('api and mcp calories.ts are byte-identical', () => {
  const here = dirname(fileURLToPath(import.meta.url)) // api/src/lib
  const apiCopy = join(here, 'calories.ts')
  const mcpCopy = join(here, '..', '..', '..', 'mcp', 'src', 'lib', 'calories.ts')
  const a = readFileSync(apiCopy, 'utf8')
  const b = readFileSync(mcpCopy, 'utf8')
  assert.equal(a, b, 'api/src/lib/calories.ts and mcp/src/lib/calories.ts have diverged — keep them identical')
})
