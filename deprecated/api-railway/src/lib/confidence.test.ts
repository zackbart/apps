import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  atwaterCalories,
  atwaterDiscrepancy,
  isAtwaterConsistent,
  needsEscalation,
  aggregateSamples,
} from './confidence.js'

test('atwaterCalories — 4/4/9', () => {
  assert.equal(atwaterCalories({ calories: 0, proteinG: 10, carbsG: 20, fatG: 5 }), 165)
})

test('atwaterCalories — subtracts fiber over-count (2 kcal/g)', () => {
  // Same macros + 8g fiber → 165 - 8*2 = 149
  assert.equal(atwaterCalories({ calories: 0, proteinG: 10, carbsG: 20, fatG: 5, fiberG: 8 }), 149)
  // fiberG absent behaves exactly like before (no deduction)
  assert.equal(atwaterCalories({ calories: 0, proteinG: 10, carbsG: 20, fatG: 5 }), 165)
})

test('atwater guardrail — high-fiber meal is no longer falsely downgraded', () => {
  // Gross 4/4/9 = 20*4 + 50*4 + 10*9 = 370; with 30g fiber the net metabolizable
  // value is 370 - 60 = 310.
  const macros = { proteinG: 20, carbsG: 50, fatG: 10, fiberG: 30 }
  // Model reports the true (net) calories — WAS tripped pre-fix (370 vs 310 = 19%),
  // now consistent because the guardrail accounts for fiber.
  assert.equal(isAtwaterConsistent({ ...macros, calories: 310 }), true)
  // Model reports gross-aligned calories (per the prompt's consistency check) —
  // still consistent (the deduction only loosens the band, never tightens it).
  assert.equal(isAtwaterConsistent({ ...macros, calories: 370 }), true)
})

test('atwaterDiscrepancy + isAtwaterConsistent', () => {
  const macros = { proteinG: 10, carbsG: 20, fatG: 5 } // → 165 kcal
  assert.equal(atwaterDiscrepancy({ ...macros, calories: 165 }), 0)
  // stated far below macro-implied → inconsistent
  assert.ok(atwaterDiscrepancy({ ...macros, calories: 100 }) > 0.15)
  assert.equal(isAtwaterConsistent({ ...macros, calories: 100 }), false)
  // stated above macro-implied (e.g. alcohol) → still consistent (negative discrepancy)
  assert.equal(isAtwaterConsistent({ ...macros, calories: 200 }), true)
  // within band
  assert.equal(isAtwaterConsistent({ ...macros, calories: 150 }), true)
})

test('needsEscalation', () => {
  assert.equal(needsEscalation('high', 0), false)
  assert.equal(needsEscalation('high', 1), true)
  assert.equal(needsEscalation('medium', 0), true)
  assert.equal(needsEscalation('low', 0), true)
})

test('aggregateSamples — tight agreement → high confidence', () => {
  const agg = aggregateSamples([
    { calories: 500, proteinG: 30, carbsG: 50, fatG: 20 },
    { calories: 510, proteinG: 31, carbsG: 49, fatG: 21 },
    { calories: 505, proteinG: 30, carbsG: 50, fatG: 20 },
  ])
  assert.equal(agg.derivedConfidence, 'high')
  assert.equal(agg.estimate.calories, 505) // median
  assert.ok(agg.calorieCV < 0.1)
})

test('aggregateSamples — wide disagreement → low confidence', () => {
  const agg = aggregateSamples([
    { calories: 200, proteinG: 10, carbsG: 20, fatG: 5 },
    { calories: 500, proteinG: 30, carbsG: 50, fatG: 20 },
    { calories: 900, proteinG: 60, carbsG: 90, fatG: 40 },
  ])
  assert.equal(agg.derivedConfidence, 'low')
})

test('aggregateSamples — single sample stays medium, empty is safe', () => {
  assert.equal(aggregateSamples([{ calories: 500, proteinG: 30, carbsG: 50, fatG: 20 }]).derivedConfidence, 'medium')
  const empty = aggregateSamples([])
  assert.equal(empty.sampleCount, 0)
  assert.equal(empty.derivedConfidence, 'low')
})
