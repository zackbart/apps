import { describe, it, expect } from 'vitest'

// ── logicalDay ────────────────────────────────────────────────────────────────
// Mirrors the function in history.tsx
function logicalDay(createdAt: string): string {
  const hour = parseInt(createdAt.slice(11, 13))
  if (hour < 4) {
    const [y, m, d] = createdAt.slice(0, 10).split('-').map(Number)
    return new Date(y!, m! - 1, d! - 1).toLocaleDateString('en-CA')
  }
  return createdAt.slice(0, 10)
}

// ── dayBoundaries ─────────────────────────────────────────────────────────────
// Mirrors the boundary logic in get-today-totals.ts (tz = UTC for tests)
function dayBoundaries(now: Date, tz = 'UTC'): { startOfDay: string; endOfDay: string } {
  const localHour = parseInt(
    now.toLocaleTimeString('en-GB', { timeZone: tz, hour12: false }).slice(0, 2),
  )
  const isBeforeFourAM = localHour < 4

  const dayStartDate = isBeforeFourAM
    ? new Date(now.getTime() - 86400000).toLocaleDateString('en-CA', { timeZone: tz })
    : now.toLocaleDateString('en-CA', { timeZone: tz })
  const dayEndDate = isBeforeFourAM
    ? now.toLocaleDateString('en-CA', { timeZone: tz })
    : new Date(now.getTime() + 86400000).toLocaleDateString('en-CA', { timeZone: tz })

  return {
    startOfDay: `${dayStartDate}T04:00:00`,
    endOfDay: `${dayEndDate}T03:59:59`,
  }
}

// ── logicalDay tests ──────────────────────────────────────────────────────────

describe('logicalDay', () => {
  it('attributes a meal at 04:00 to the same calendar date', () => {
    expect(logicalDay('2026-03-18T04:00:00')).toBe('2026-03-18')
  })

  it('attributes a meal at 23:59 to the same calendar date', () => {
    expect(logicalDay('2026-03-18T23:59:00')).toBe('2026-03-18')
  })

  it('attributes a midnight meal (00:00) to the previous calendar date', () => {
    expect(logicalDay('2026-03-18T00:00:00')).toBe('2026-03-17')
  })

  it('attributes a 03:59 meal to the previous calendar date', () => {
    expect(logicalDay('2026-03-18T03:59:00')).toBe('2026-03-17')
  })

  it('handles month rollover correctly (Mar 1 → Feb 28, non-leap)', () => {
    expect(logicalDay('2026-03-01T02:00:00')).toBe('2026-02-28')
  })

  it('handles month rollover correctly (Mar 1 → Feb 29, leap year)', () => {
    expect(logicalDay('2024-03-01T02:00:00')).toBe('2024-02-29')
  })

  it('handles year rollover correctly (Jan 1 → Dec 31)', () => {
    expect(logicalDay('2026-01-01T01:00:00')).toBe('2025-12-31')
  })
})

// ── dayBoundaries tests ───────────────────────────────────────────────────────

describe('dayBoundaries', () => {
  it('during the day (10:00 AM) — window is today 04:00 to tomorrow 03:59', () => {
    const now = new Date('2026-03-18T10:00:00Z')
    const { startOfDay, endOfDay } = dayBoundaries(now)
    expect(startOfDay).toBe('2026-03-18T04:00:00')
    expect(endOfDay).toBe('2026-03-19T03:59:59')
  })

  it('at exactly 04:00 — window starts today', () => {
    const now = new Date('2026-03-18T04:00:00Z')
    const { startOfDay, endOfDay } = dayBoundaries(now)
    expect(startOfDay).toBe('2026-03-18T04:00:00')
    expect(endOfDay).toBe('2026-03-19T03:59:59')
  })

  it('before 04:00 (02:00 AM) — window rolls back to previous day', () => {
    const now = new Date('2026-03-18T02:00:00Z')
    const { startOfDay, endOfDay } = dayBoundaries(now)
    expect(startOfDay).toBe('2026-03-17T04:00:00')
    expect(endOfDay).toBe('2026-03-18T03:59:59')
  })

  it('at 03:59 — still in the previous day window', () => {
    const now = new Date('2026-03-18T03:59:00Z')
    const { startOfDay, endOfDay } = dayBoundaries(now)
    expect(startOfDay).toBe('2026-03-17T04:00:00')
    expect(endOfDay).toBe('2026-03-18T03:59:59')
  })

  it('a meal at 04:00:00 is inside the window', () => {
    const now = new Date('2026-03-18T10:00:00Z')
    const { startOfDay, endOfDay } = dayBoundaries(now)
    const mealTime = '2026-03-18T04:00:00'
    expect(mealTime >= startOfDay && mealTime <= endOfDay).toBe(true)
  })

  it('a meal at 03:59:59 is outside the window (prior day)', () => {
    const now = new Date('2026-03-18T10:00:00Z')
    const { startOfDay, endOfDay } = dayBoundaries(now)
    const mealTime = '2026-03-18T03:59:59'
    expect(mealTime >= startOfDay && mealTime <= endOfDay).toBe(false)
  })

  it('a meal at 03:59:59 the next morning is inside the window', () => {
    const now = new Date('2026-03-18T10:00:00Z')
    const { startOfDay, endOfDay } = dayBoundaries(now)
    const mealTime = '2026-03-19T03:59:59'
    expect(mealTime >= startOfDay && mealTime <= endOfDay).toBe(true)
  })

  it('a meal at 04:00:00 the next morning is outside the window', () => {
    const now = new Date('2026-03-18T10:00:00Z')
    const { startOfDay, endOfDay } = dayBoundaries(now)
    const mealTime = '2026-03-19T04:00:00'
    expect(mealTime >= startOfDay && mealTime <= endOfDay).toBe(false)
  })
})
