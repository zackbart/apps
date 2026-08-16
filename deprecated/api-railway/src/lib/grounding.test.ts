import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseGrams, groundMealItems, type RawAnalyzedItem } from './grounding.js'

test('parseGrams — extracts grams from common quantity formats', () => {
  assert.equal(parseGrams('6 oz (170g)'), 170)
  assert.equal(parseGrams('1 cup (186g)'), 186)
  assert.equal(parseGrams('170 g'), 170)
  assert.equal(parseGrams('2 × 61g'), 122)
  assert.equal(parseGrams('2 x 61g'), 122)
})

test('parseGrams — null when no gram figure', () => {
  assert.equal(parseGrams('1 serving'), null)
  assert.equal(parseGrams('1 cup'), null)
  assert.equal(parseGrams(''), null)
})

test('parseGrams — bails on ambiguous multiple gram figures', () => {
  assert.equal(parseGrams('170g cooked from 200g raw'), null) // ambiguous → skip
  assert.equal(parseGrams('100g (100g total)'), 100) // same figure repeated → fine
  assert.equal(parseGrams('1 lb (454g)'), 454) // single figure → fine
})

function item(over: Partial<RawAnalyzedItem>): RawAnalyzedItem {
  return { name: 'x', quantity: '1 serving', calories: 0, protein_g: 0, carbs_g: 0, fat_g: 0, ...over }
}

test('groundMealItems — corrects a clearly-wrong value', () => {
  // 14g olive oil should be ~124 cal; model said 10
  const { items, corrections } = groundMealItems([
    item({ name: 'olive oil', quantity: '1 tbsp (14g)', calories: 10, fat_g: 1 }),
  ])
  assert.equal(corrections.length, 1)
  assert.equal(corrections[0].matchedFood, 'Olive oil')
  assert.equal(items[0].calories, 124) // 884 * 0.14
  assert.equal(items[0].fat_g, 14)
})

test('groundMealItems — leaves a reasonable estimate untouched', () => {
  // 170g chicken breast ≈ 281 cal; model said 280 (within tolerance)
  const { items, corrections } = groundMealItems([
    item({ name: 'grilled chicken breast', quantity: '6 oz (170g)', calories: 280, protein_g: 53 }),
  ])
  assert.equal(corrections.length, 0)
  assert.equal(items[0].calories, 280)
})

test('groundMealItems — skips when no grams or no canonical match', () => {
  const { corrections } = groundMealItems([
    item({ name: 'olive oil', quantity: '1 tbsp', calories: 5 }), // no grams
    item({ name: 'mystery curry', quantity: '1 bowl (300g)', calories: 50 }), // no match
  ])
  assert.equal(corrections.length, 0)
})
