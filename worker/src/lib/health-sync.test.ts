import assert from 'node:assert/strict'
import test from 'node:test'
import { healthSyncSchema } from './health-sync'

const day = {
  date: '2026-08-16',
  activeKcal: 420,
  steps: 8_500,
  updatedAt: '2026-08-16T15:00:00.000Z',
}

test('Health sync accepts only active energy and steps', () => {
  assert.equal(healthSyncSchema.safeParse({ dailyHealth: [day] }).success, true)
  assert.equal(healthSyncSchema.safeParse({ dailyHealth: [{ ...day, basalKcal: 1_500 }] }).success, false)
  assert.equal(healthSyncSchema.safeParse({ dailyHealth: [day], burns: [] }).success, false)
  assert.equal(healthSyncSchema.safeParse({ dailyHealth: [day], bodyMetrics: [] }).success, false)
  assert.equal(healthSyncSchema.safeParse({ dailyHealth: [day], dailyBudgets: [] }).success, false)
})
