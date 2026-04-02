import { describe, it, expect } from 'vitest'

// Mirrors the function in history.tsx — uses browser timezone
// In tests, Date runs in the system timezone (or TZ env var)
function logicalDay(createdAt: string): string {
  return new Date(createdAt).toLocaleDateString('en-CA')
}

// Mirrors getDayRange from api/src/lib/day-boundary.ts
// Returns UTC ISO boundaries for midnight-to-midnight in the given timezone
function dayBoundaries(now: Date, tz = 'UTC'): { startOfDay: string; endOfDay: string } {
  const todayStr = now.toLocaleDateString('en-CA', { timeZone: tz })
  const tomorrowDate = new Date(now.getTime() + 86400000)
  const tomorrowStr = tomorrowDate.toLocaleDateString('en-CA', { timeZone: tz })

  // Convert local midnight to UTC
  function localMidnightToUTC(dateStr: string, timezone: string): string {
    const ref = new Date(`${dateStr}T12:00:00Z`)
    const utcHour = ref.getUTCHours()
    const tzHour = parseInt(
      ref.toLocaleTimeString('en-GB', { timeZone: timezone, hour12: false }).slice(0, 2),
    )
    const tzMinute = parseInt(
      ref.toLocaleTimeString('en-GB', { timeZone: timezone, hour12: false }).slice(3, 5),
    )
    let offsetMinutes = (tzHour - utcHour) * 60 + (tzMinute - ref.getUTCMinutes())
    if (offsetMinutes > 720) offsetMinutes -= 1440
    if (offsetMinutes < -720) offsetMinutes += 1440
    const midnightUTC = new Date(`${dateStr}T00:00:00Z`)
    midnightUTC.setMinutes(midnightUTC.getMinutes() - offsetMinutes)
    return midnightUTC.toISOString()
  }

  return {
    startOfDay: localMidnightToUTC(todayStr, tz),
    endOfDay: localMidnightToUTC(tomorrowStr, tz),
  }
}

describe('logicalDay (midnight boundary)', () => {
  // Note: these tests assume TZ=UTC in the test environment
  it('attributes a meal at 00:00 UTC to that calendar date', () => {
    expect(logicalDay('2026-03-18T00:00:00Z')).toBe('2026-03-18')
  })

  it('attributes a meal at 23:59 UTC to that calendar date', () => {
    expect(logicalDay('2026-03-18T23:59:00Z')).toBe('2026-03-18')
  })

  it('attributes a meal at 04:00 UTC to that calendar date', () => {
    expect(logicalDay('2026-03-18T04:00:00Z')).toBe('2026-03-18')
  })

  it('attributes a meal at 03:59 UTC to that calendar date', () => {
    expect(logicalDay('2026-03-18T03:59:00Z')).toBe('2026-03-18')
  })
})

describe('dayBoundaries (midnight, UTC)', () => {
  it('at 10:00 AM — window is today 00:00 to tomorrow 00:00', () => {
    const now = new Date('2026-03-18T10:00:00Z')
    const { startOfDay, endOfDay } = dayBoundaries(now)
    expect(startOfDay).toBe('2026-03-18T00:00:00.000Z')
    expect(endOfDay).toBe('2026-03-19T00:00:00.000Z')
  })

  it('at exactly midnight — window starts today', () => {
    const now = new Date('2026-03-18T00:00:00Z')
    const { startOfDay, endOfDay } = dayBoundaries(now)
    expect(startOfDay).toBe('2026-03-18T00:00:00.000Z')
    expect(endOfDay).toBe('2026-03-19T00:00:00.000Z')
  })

  it('at 23:59 — still in today window', () => {
    const now = new Date('2026-03-18T23:59:00Z')
    const { startOfDay, endOfDay } = dayBoundaries(now)
    expect(startOfDay).toBe('2026-03-18T00:00:00.000Z')
    expect(endOfDay).toBe('2026-03-19T00:00:00.000Z')
  })

  it('a meal at 00:00:00.000Z is inside the window (>= start)', () => {
    const now = new Date('2026-03-18T10:00:00Z')
    const { startOfDay, endOfDay } = dayBoundaries(now)
    const mealTime = '2026-03-18T00:00:00.000Z'
    expect(mealTime >= startOfDay && mealTime < endOfDay).toBe(true)
  })

  it('a meal at 23:59:59.999Z is inside the window (< end)', () => {
    const now = new Date('2026-03-18T10:00:00Z')
    const { startOfDay, endOfDay } = dayBoundaries(now)
    const mealTime = '2026-03-18T23:59:59.999Z'
    expect(mealTime >= startOfDay && mealTime < endOfDay).toBe(true)
  })

  it('a meal at next day 00:00:00.000Z is outside the window', () => {
    const now = new Date('2026-03-18T10:00:00Z')
    const { startOfDay, endOfDay } = dayBoundaries(now)
    const mealTime = '2026-03-19T00:00:00.000Z'
    expect(mealTime >= startOfDay && mealTime < endOfDay).toBe(false)
  })
})
