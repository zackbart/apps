import assert from 'node:assert/strict'
import test from 'node:test'
import { healthSyncSchema } from './health-sync'

const day = {
  date: '2026-08-16',
  activeKcal: 420,
  steps: 8_500,
  updatedAt: '2026-08-16T15:00:00.000Z',
}
const profile = {
  weightKg: 80,
  heightCm: 180,
  age: 35,
  biologicalSex: 'male' as const,
  updatedAt: '2026-08-16T15:00:00.000Z',
}

test('Health sync accepts only the selected activity and profile fields', () => {
  assert.equal(healthSyncSchema.safeParse({ dailyHealth: [day], profile }).success, true)
  assert.equal(healthSyncSchema.safeParse({ dailyHealth: [{ ...day, basalKcal: 1_500 }], profile }).success, false)
  assert.equal(healthSyncSchema.safeParse({ dailyHealth: [day], profile, burns: [] }).success, false)
  assert.equal(healthSyncSchema.safeParse({ dailyHealth: [day], profile: { ...profile, bodyFatPct: 20 } }).success, false)
  assert.equal(healthSyncSchema.safeParse({ dailyHealth: [day, day], profile }).success, false)
})
