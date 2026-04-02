import { describe, it, expect } from 'vitest'

// ── dayBoundaries (reused from 4am-day-boundary.test.ts) ─────────────────────
function dayBoundaries(now: Date, tz = 'UTC'): { startOfDay: string; endOfDay: string } {
  const todayStr = now.toLocaleDateString('en-CA', { timeZone: tz })
  const tomorrowDate = new Date(now.getTime() + 86400000)
  const tomorrowStr = tomorrowDate.toLocaleDateString('en-CA', { timeZone: tz })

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

// ── deficit calculation ──────────────────────────────────────────────────────
function calculateDeficit(consumed: number, burned: number): {
  net: number
  label: 'deficit' | 'surplus' | 'balanced'
} {
  const net = consumed - burned
  if (net < 0) return { net, label: 'deficit' }
  if (net > 0) return { net, label: 'surplus' }
  return { net: 0, label: 'balanced' }
}

// ── burns within day boundary ────────────────────────────────────────────────
function isBurnInDay(burnCreatedAt: string, now: Date, tz = 'UTC'): boolean {
  const { startOfDay, endOfDay } = dayBoundaries(now, tz)
  return burnCreatedAt >= startOfDay && burnCreatedAt < endOfDay
}

// ── deficit calculation tests ────────────────────────────────────────────────

describe('calculateDeficit', () => {
  it('returns deficit when burned exceeds consumed', () => {
    const result = calculateDeficit(1500, 2000)
    expect(result.net).toBe(-500)
    expect(result.label).toBe('deficit')
  })

  it('returns surplus when consumed exceeds burned', () => {
    const result = calculateDeficit(2500, 1800)
    expect(result.net).toBe(700)
    expect(result.label).toBe('surplus')
  })

  it('returns balanced when consumed equals burned', () => {
    const result = calculateDeficit(2000, 2000)
    expect(result.net).toBe(0)
    expect(result.label).toBe('balanced')
  })

  it('handles zero consumed and zero burned', () => {
    const result = calculateDeficit(0, 0)
    expect(result.net).toBe(0)
    expect(result.label).toBe('balanced')
  })

  it('handles zero consumed with burns', () => {
    const result = calculateDeficit(0, 500)
    expect(result.net).toBe(-500)
    expect(result.label).toBe('deficit')
  })

  it('handles consumed with zero burns', () => {
    const result = calculateDeficit(1500, 0)
    expect(result.net).toBe(1500)
    expect(result.label).toBe('surplus')
  })
})

// ── burns within midnight boundary tests ────────────────────────────────────

describe('burns within midnight day boundary', () => {
  it('a burn at 10 AM is in the current day', () => {
    const now = new Date('2026-03-18T14:00:00Z')
    expect(isBurnInDay('2026-03-18T10:00:00.000Z', now)).toBe(true)
  })

  it('a burn at 05:00 is in the current day', () => {
    const now = new Date('2026-03-18T14:00:00Z')
    expect(isBurnInDay('2026-03-18T05:00:00.000Z', now)).toBe(true)
  })

  it('a burn at 00:00:00 is in the current day', () => {
    const now = new Date('2026-03-18T14:00:00Z')
    expect(isBurnInDay('2026-03-18T00:00:00.000Z', now)).toBe(true)
  })

  it('a burn at 23:59:59.999Z today IS in the current day', () => {
    const now = new Date('2026-03-18T14:00:00Z')
    expect(isBurnInDay('2026-03-18T23:59:59.999Z', now)).toBe(true)
  })

  it('a burn at next day 00:00:00Z is NOT in the current day', () => {
    const now = new Date('2026-03-18T14:00:00Z')
    expect(isBurnInDay('2026-03-19T00:00:00.000Z', now)).toBe(false)
  })

  it('when current time is 02:00 AM, belongs to current day window', () => {
    const now = new Date('2026-03-18T02:00:00Z')
    // At 2 AM UTC on Mar 18, we're in "Mar 18's" midnight window (00:00 to 24:00)
    expect(isBurnInDay('2026-03-18T00:00:00.000Z', now)).toBe(true)
    expect(isBurnInDay('2026-03-18T02:00:00.000Z', now)).toBe(true)
    expect(isBurnInDay('2026-03-19T00:00:00.000Z', now)).toBe(false)
  })
})
