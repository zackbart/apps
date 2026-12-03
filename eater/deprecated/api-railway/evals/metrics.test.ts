import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  mae,
  mape,
  pctWithin,
  calibration,
  summarize,
  type EvalRecord,
  type Nutrients,
} from './metrics.js'

// ---------------------------------------------------------------------------
// mae
// ---------------------------------------------------------------------------

test('mae: hand-computed mean of absolute errors', () => {
  // |10-12|=2, |20-15|=5, |30-30|=0 -> (2+5+0)/3 = 7/3
  assert.equal(mae([10, 20, 30], [12, 15, 30]), 7 / 3)
})

test('mae: perfect estimates give 0', () => {
  assert.equal(mae([5, 5, 5], [5, 5, 5]), 0)
})

test('mae: empty input returns null', () => {
  assert.equal(mae([], []), null)
})

test('mae: length mismatch throws', () => {
  assert.throws(() => mae([1, 2], [1]), /length mismatch/)
})

// ---------------------------------------------------------------------------
// mape
// ---------------------------------------------------------------------------

test('mape: hand-computed percentage error', () => {
  // |110-100|/100 = 10%, |180-200|/200 = 10% -> mean 10%
  const r = mape([110, 180], [100, 200])
  assert.equal(r.value, 10)
  assert.equal(r.included, 2)
  assert.equal(r.excludedZeroTruth, 0)
})

test('mape: zero ground truth is excluded, not divided by', () => {
  // First record truth 0 -> excluded. Second: |90-100|/100 = 10%.
  const r = mape([50, 90], [0, 100])
  assert.equal(r.value, 10)
  assert.equal(r.included, 1)
  assert.equal(r.excludedZeroTruth, 1)
})

test('mape: all-zero truths yields null value', () => {
  const r = mape([5, 7], [0, 0])
  assert.equal(r.value, null)
  assert.equal(r.included, 0)
  assert.equal(r.excludedZeroTruth, 2)
})

test('mape: empty input', () => {
  const r = mape([], [])
  assert.equal(r.value, null)
  assert.equal(r.included, 0)
  assert.equal(r.excludedZeroTruth, 0)
})

test('mape: length mismatch throws', () => {
  assert.throws(() => mape([1], [1, 2]), /length mismatch/)
})

// ---------------------------------------------------------------------------
// pctWithin
// ---------------------------------------------------------------------------

test('pctWithin: counts estimates inside the tolerance band', () => {
  // truths 100,100,100,100. estimates 100 (0%), 109 (9%), 111 (11%), 80 (20%).
  // Within +/-10%: 100, 109 -> 2/4 = 0.5
  assert.equal(pctWithin([100, 109, 111, 80], [100, 100, 100, 100], 10), 0.5)
})

test('pctWithin: boundary is inclusive (exactly 10% counts)', () => {
  // |110-100|/100 = 10% exactly -> within
  assert.equal(pctWithin([110], [100], 10), 1)
})

test('pctWithin: 20% band wider than 10%', () => {
  assert.equal(pctWithin([100, 109, 111, 80], [100, 100, 100, 100], 20), 1)
})

test('pctWithin: zero truth only counts when estimate is exactly zero', () => {
  // truth 0 with est 0 -> hit; truth 0 with est 5 -> miss
  assert.equal(pctWithin([0, 5], [0, 0], 10), 0.5)
})

test('pctWithin: empty input returns null', () => {
  assert.equal(pctWithin([], [], 10), null)
})

test('pctWithin: length mismatch throws', () => {
  assert.throws(() => pctWithin([1, 2], [1], 10), /length mismatch/)
})

// ---------------------------------------------------------------------------
// calibration
// ---------------------------------------------------------------------------

function rec(
  fixtureId: string,
  estimate: Nutrients,
  groundTruth: Nutrients,
  confidence: EvalRecord['confidence'],
): EvalRecord {
  return { fixtureId, estimate, groundTruth, confidence }
}

function n(calories: number, proteinG = 0, carbsG = 0, fatG = 0): Nutrients {
  return { calories, proteinG, carbsG, fatG }
}

test('calibration: always returns high/medium/low in stable order', () => {
  const buckets = calibration([])
  assert.deepEqual(
    buckets.map((b) => b.confidence),
    ['high', 'medium', 'low'],
  )
  for (const b of buckets) {
    assert.equal(b.count, 0)
    assert.equal(b.calorieMae, null)
    assert.equal(b.calorieMape.value, null)
    assert.equal(b.pctWithin10, null)
    assert.equal(b.pctWithin20, null)
  }
})

test('calibration: per-bucket calorie error computed independently', () => {
  const records = [
    // high bucket: estimates 105, 90 vs truth 100, 100
    rec('a', n(105), n(100), 'high'),
    rec('b', n(90), n(100), 'high'),
    // low bucket: estimate 200 vs truth 100 (100% error, outside both bands)
    rec('c', n(200), n(100), 'low'),
  ]
  const buckets = calibration(records)
  const high = buckets.find((b) => b.confidence === 'high')!
  const medium = buckets.find((b) => b.confidence === 'medium')!
  const low = buckets.find((b) => b.confidence === 'low')!

  // high: MAE = (5 + 10)/2 = 7.5 ; MAPE = (5% + 10%)/2 = 7.5%
  assert.equal(high.count, 2)
  assert.equal(high.calorieMae, 7.5)
  assert.equal(high.calorieMape.value, 7.5)
  // 105 is within 10%, 90 is within 10% -> both within
  assert.equal(high.pctWithin10, 1)
  assert.equal(high.pctWithin20, 1)

  // medium empty
  assert.equal(medium.count, 0)
  assert.equal(medium.calorieMae, null)

  // low: MAE = 100, MAPE = 100%, nothing within 20%
  assert.equal(low.count, 1)
  assert.equal(low.calorieMae, 100)
  assert.equal(low.calorieMape.value, 100)
  assert.equal(low.pctWithin10, 0)
  assert.equal(low.pctWithin20, 0)
})

// ---------------------------------------------------------------------------
// summarize
// ---------------------------------------------------------------------------

test('summarize: rolls up per-nutrient stats and within-band fractions', () => {
  const records = [
    rec('a', n(110, 22, 30, 11), n(100, 20, 30, 10), 'high'),
    rec('b', n(80, 10, 50, 5), n(100, 20, 50, 10), 'low'),
  ]
  const s = summarize(records)

  assert.equal(s.total, 2)

  // calories MAE = (|110-100| + |80-100|)/2 = (10 + 20)/2 = 15
  assert.equal(s.perNutrient.calories.mae, 15)
  // calories MAPE = (10% + 20%)/2 = 15%
  assert.equal(s.perNutrient.calories.mape.value, 15)

  // protein MAE = (|22-20| + |10-20|)/2 = (2 + 10)/2 = 6
  assert.equal(s.perNutrient.proteinG.mae, 6)

  // carbs perfect on both -> MAE 0, MAPE 0
  assert.equal(s.perNutrient.carbsG.mae, 0)
  assert.equal(s.perNutrient.carbsG.mape.value, 0)

  // calories within +/-10%: a is exactly 10% (within), b is 20% (out) -> 1/2
  assert.equal(s.caloriesWithin10Pct, 0.5)
  // within +/-20%: both -> 1
  assert.equal(s.caloriesWithin20Pct, 1)

  // calibration buckets present
  assert.equal(s.calibration.length, 3)
})

test('summarize: empty input is well-defined', () => {
  const s = summarize([])
  assert.equal(s.total, 0)
  assert.equal(s.perNutrient.calories.mae, null)
  assert.equal(s.perNutrient.calories.mape.value, null)
  assert.equal(s.caloriesWithin10Pct, null)
  assert.equal(s.caloriesWithin20Pct, null)
  assert.equal(s.calibration.length, 3)
})
