import assert from 'node:assert/strict'
import test from 'node:test'
import { budgetSourceFor, computeBudget, computeEffectiveBudget, stepsToCalories } from './calories'

const profile = {
  latestWeightKg: 80,
  heightCm: 180,
  age: 35,
  biologicalSex: 'male',
}

test('a missing body profile produces no calorie budget', () => {
  const result = computeBudget({ settings: null, activityCalories: 320, steps: 8_000 })

  assert.equal(result.budget, null)
  assert.equal(result.basal, null)
  assert.equal(result.basalSource, 'none')
})

test('a complete body profile produces a Mifflin-St Jeor budget', () => {
  const result = computeBudget({ settings: profile, activityCalories: 320, steps: 4_321 })

  assert.equal(result.basal, 1_755)
  assert.equal(result.activeEnergy, 320)
  assert.equal(result.budget, 2_075)
  assert.equal(result.activitySource, 'healthkit')
})

test('legacy composition fields do not bypass the required profile', () => {
  const result = computeBudget({ settings: { latestLeanMassKg: 60, latestBodyFatPct: 20 } })

  assert.equal(result.budget, null)
})

test('steps estimate activity only when Active Energy is missing', () => {
  assert.equal(computeBudget({ settings: profile, activityCalories: 300, steps: 20_000 }).activeEnergy, 300)
  assert.equal(computeBudget({ settings: profile, activityCalories: null, steps: 20_000 }).activeEnergy, 700)
  assert.equal(stepsToCalories(20_000), 700)
})

test('budget sources describe the data used', () => {
  assert.equal(budgetSourceFor(computeBudget({ settings: null, activityCalories: 300 })), 'none')
  assert.equal(budgetSourceFor(computeBudget({ settings: profile, activityCalories: 300 })), 'healthkit')
  assert.equal(budgetSourceFor(computeBudget({ settings: profile, steps: 8_000 })), 'steps')
  assert.equal(budgetSourceFor(computeBudget({ settings: profile })), 'bmr')
})

test('effective budgets use Health steps before manual steps', () => {
  assert.equal(computeEffectiveBudget({ settings: { ...profile, dailySteps: 10_000 } }).activeEnergy,350)
  assert.equal(computeEffectiveBudget({ settings: { ...profile, dailySteps: 10_000 }, healthSteps: 8_000 }).activeEnergy,280)
  assert.equal(computeEffectiveBudget({ settings: { ...profile, dailySteps: 10_000 }, healthSteps: 8_000, activityCalories: 400 }).activeEnergy,400)
})
