import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  mifflinStJeorBMR,
  katchMcArdleBMR,
  bmrFromBodyStats,
  computeBudget,
  readBodyStats,
  stepsActiveEnergy,
  stepsToCalories,
  FLAT_BMR,
} from './calories.js'

test('mifflinStJeorBMR — male and female', () => {
  // 10*80 + 6.25*180 - 5*30 = 1775; +5 (male) = 1780, -161 (female) = 1614
  assert.equal(mifflinStJeorBMR({ weightKg: 80, heightCm: 180, age: 30, biologicalSex: 'male' }), 1780)
  assert.equal(mifflinStJeorBMR({ weightKg: 80, heightCm: 180, age: 30, biologicalSex: 'female' }), 1614)
})

test('mifflinStJeorBMR — null when inputs missing', () => {
  assert.equal(mifflinStJeorBMR({ weightKg: 80, heightCm: 180, age: 30 }), null)
  assert.equal(mifflinStJeorBMR({ weightKg: 80, heightCm: 180, biologicalSex: 'male' }), null)
  assert.equal(mifflinStJeorBMR({}), null)
})

test('katchMcArdleBMR — from lean mass and from body fat %', () => {
  // 370 + 21.6*64 = 1752.4
  assert.equal(katchMcArdleBMR({ leanBodyMassKg: 64 }), 1752.4)
  // 80kg @ 20% fat → LBM 64 → same
  assert.equal(katchMcArdleBMR({ weightKg: 80, bodyFatPercentage: 20 }), 1752.4)
  assert.equal(katchMcArdleBMR({ weightKg: 80, bodyFatPercentage: 0.2 }), 1752.4)
  assert.equal(katchMcArdleBMR({ weightKg: 80 }), null)
})

test('bmrFromBodyStats — prefers Katch-McArdle when composition known', () => {
  const stats = { weightKg: 80, heightCm: 180, age: 30, biologicalSex: 'male' as const, bodyFatPercentage: 20 }
  assert.equal(bmrFromBodyStats(stats), 1752.4) // Katch wins over Mifflin's 1780
  assert.equal(bmrFromBodyStats({ weightKg: 80, heightCm: 180, age: 30, biologicalSex: 'male' }), 1780)
  assert.equal(bmrFromBodyStats(null), null)
})

test('computeBudget — BMR basal + step activity, no burns', () => {
  const r = computeBudget({
    bodyStats: { weightKg: 80, heightCm: 180, age: 30, biologicalSex: 'male' },
    dailySteps: 10000,
    activityCalories: 0,
  })
  assert.equal(r.basal, 1780)
  assert.equal(r.basalSource, 'bmr')
  assert.equal(r.activeEnergy, 350) // 10000 * 0.035
  assert.equal(r.activitySource, 'steps')
  assert.equal(r.budget, 2130)
})

test('computeBudget — does NOT double-count steps and burns (takes max)', () => {
  const r = computeBudget({
    bodyStats: { weightKg: 80, heightCm: 180, age: 30, biologicalSex: 'male' },
    dailySteps: 10000, // step energy 350
    activityCalories: 500, // measured burns
  })
  // budget = 1780 + max(500, 350) = 2280  (NOT 1780 + 350 + 500 = 2630)
  assert.equal(r.budget, 2280)
  assert.equal(r.activitySource, 'burns')
})

test('computeBudget — falls back to flat 1500 when no body stats (no regression for step-only)', () => {
  const r = computeBudget({ bodyStats: null, dailySteps: 10000, activityCalories: 0 })
  // matches legacy 1500 + 10000*0.035 = 1850
  assert.equal(r.basal, FLAT_BMR)
  assert.equal(r.basalSource, 'flat')
  assert.equal(r.budget, 1850)
  assert.equal(r.budget, stepsToCalories(10000))
})

test('computeBudget — no steps, no burns → basal only', () => {
  const r = computeBudget({ bodyStats: null, dailySteps: 0, activityCalories: 0 })
  assert.equal(r.budget, 1500)
  assert.equal(r.activitySource, 'none')
})

test('stepsActiveEnergy — guards non-positive', () => {
  assert.equal(stepsActiveEnergy(0), 0)
  assert.equal(stepsActiveEnergy(-5), 0)
  assert.equal(stepsActiveEnergy(1000), 35)
})

test('readBodyStats — maps the iOS HealthKit snapshot keys, null when empty', () => {
  assert.equal(readBodyStats({}), null)
  assert.equal(readBodyStats(null), null)
  // Keys must match what iOS HealthKitService.syncBodyMetrics writes:
  // latestWeightKg / latestBodyFatPct / latestLeanMassKg / heightCm / age / biologicalSex.
  const s = readBodyStats({
    latestWeightKg: 80,
    heightCm: 180,
    age: 30,
    biologicalSex: 'Male',
    latestBodyFatPct: 18,
    latestLeanMassKg: 64,
  })
  assert.deepEqual(s, { weightKg: 80, heightCm: 180, age: 30, biologicalSex: 'male', leanBodyMassKg: 64, bodyFatPercentage: 18 })
})

test('readBodyStats — ignores the old server-side key names (regression guard)', () => {
  // These were the names the server used to read; iOS never wrote them.
  assert.equal(readBodyStats({ bodyMassKg: 80, bodyFatPercentage: 18, leanBodyMassKg: 64 }), null)
})

test('readBodyStats — body fat alone is enough to return stats (hasAny includes it)', () => {
  const s = readBodyStats({ latestWeightKg: 80, latestBodyFatPct: 18 })
  assert.deepEqual(s, { weightKg: 80, heightCm: null, age: null, biologicalSex: null, leanBodyMassKg: null, bodyFatPercentage: 18 })
  // …and even body fat with no weight still trips hasAny (was previously dropped).
  assert.notEqual(readBodyStats({ latestBodyFatPct: 18 }), null)
})

test('readBodyStats → bmrFromBodyStats end-to-end from a realistic iOS doc', () => {
  // HealthKit body fat is stored 0–100 (e.g. 20.0); Katch-McArdle normalizes >1.
  const s = readBodyStats({ latestWeightKg: 80, heightCm: 180, age: 30, biologicalSex: 'male', latestBodyFatPct: 20 })
  assert.equal(bmrFromBodyStats(s), 1752.4) // 370 + 21.6 * (80 * 0.8)
})
