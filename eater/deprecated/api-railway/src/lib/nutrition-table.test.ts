import { test } from 'node:test'
import assert from 'node:assert/strict'
import { lookupFood, renderNutritionReferenceTable, NUTRITION_TABLE } from './nutrition-table.js'

test('lookupFood — matches canonical names and aliases', () => {
  assert.equal(lookupFood('Chicken breast cooked')?.name, 'Chicken breast cooked')
  assert.equal(lookupFood('grilled chicken breast')?.name, 'Chicken breast cooked')
  assert.equal(lookupFood('a drizzle of olive oil')?.name, 'Olive oil')
  assert.equal(lookupFood('White Rice')?.name, 'White rice cooked')
})

test('lookupFood — prefers more specific match', () => {
  // "chicken breast" should beat the looser "chicken thigh"/generic
  assert.equal(lookupFood('chicken breast')?.name, 'Chicken breast cooked')
})

test('lookupFood — null when no confident match', () => {
  assert.equal(lookupFood('quinoa tabbouleh'), null)
  assert.equal(lookupFood(''), null)
})

test('lookupFood — whole-word matching avoids substring false positives', () => {
  assert.equal(lookupFood('licorice'), null) // must NOT match "rice"
  assert.equal(lookupFood('eggplant parmesan'), null) // must NOT match "egg"
  assert.equal(lookupFood('green beans'), null) // generic "beans" alias removed
  assert.equal(lookupFood('broiled fish'), null) // must NOT match "oil"
})

test('lookupFood — single-token aliases do not ground compound foods', () => {
  // The word appears, but the dish is a different food. Must NOT ground.
  assert.equal(lookupFood('rice crackers'), null) // not White rice
  assert.equal(lookupFood('banana bread'), null) // not a Banana
  assert.equal(lookupFood('turkey sausage'), null) // not Turkey breast
  assert.equal(lookupFood('butter chicken'), null) // not Butter
  // Bare single-word names still ground via the exact pass.
  assert.equal(lookupFood('rice')?.name, 'White rice cooked')
  assert.equal(lookupFood('banana')?.name, 'Banana')
  // Multi-word aliases still match as a contiguous run.
  assert.equal(lookupFood('grilled chicken breast')?.name, 'Chicken breast cooked')
  assert.equal(lookupFood('a drizzle of olive oil')?.name, 'Olive oil')
})

test('lookupFood — strips macro-neutral prep words to recover common phrasings', () => {
  // "<prep> <food>" grounds to the bare food when prep doesn't change macros.
  assert.equal(lookupFood('grilled salmon')?.name, 'Salmon cooked')
  assert.equal(lookupFood('steamed broccoli')?.name, 'Broccoli cooked')
  assert.equal(lookupFood('sliced avocado')?.name, 'Avocado')
  assert.equal(lookupFood('plain oatmeal')?.name, 'Oatmeal cooked')
  assert.equal(lookupFood('raw spinach')?.name, 'Spinach raw')
  assert.equal(lookupFood('baked sweet potato')?.name, 'Sweet potato baked') // strips to multi-word "sweet potato"
  assert.equal(lookupFood('fresh sliced banana')?.name, 'Banana') // strips multiple prep words
})

test('lookupFood — calorie-changing prep words are NOT stripped', () => {
  // These preparations materially change macros, so they must stay unmatched.
  assert.equal(lookupFood('fried rice'), null) // ≠ White rice (oil, egg)
  assert.equal(lookupFood('creamed spinach'), null) // ≠ Spinach raw (cream, butter)
  assert.equal(lookupFood('smoked salmon'), null) // ≠ Salmon cooked
})

test('renderNutritionReferenceTable — includes canonical values, covers all foods', () => {
  const rendered = renderNutritionReferenceTable()
  assert.ok(rendered.includes('Olive oil: 884cal 0P 0C 100F'))
  assert.ok(rendered.includes('Chicken breast cooked: 165cal 31P 0C 3.6F'))
  // every food appears exactly once
  for (const food of NUTRITION_TABLE) {
    assert.ok(rendered.includes(`${food.name}: ${food.calories}cal`), `missing ${food.name}`)
  }
})
