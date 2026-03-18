import { describe, it, expect } from 'vitest'

// ── dayBoundaries (reused from 4am-day-boundary.test.ts) ─────────────────────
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
  return burnCreatedAt >= startOfDay && burnCreatedAt <= endOfDay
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

// ── burns within 4 AM boundary tests ────────────────────────────────────────

describe('burns within 4 AM day boundary', () => {
  it('a burn at 10 AM is in the current day', () => {
    const now = new Date('2026-03-18T14:00:00Z')
    expect(isBurnInDay('2026-03-18T10:00:00', now)).toBe(true)
  })

  it('a burn at 05:00 is in the current day', () => {
    const now = new Date('2026-03-18T14:00:00Z')
    expect(isBurnInDay('2026-03-18T05:00:00', now)).toBe(true)
  })

  it('a burn at 04:00 is in the current day', () => {
    const now = new Date('2026-03-18T14:00:00Z')
    expect(isBurnInDay('2026-03-18T04:00:00', now)).toBe(true)
  })

  it('a burn at 03:59 today is NOT in the current day (belongs to yesterday)', () => {
    const now = new Date('2026-03-18T14:00:00Z')
    expect(isBurnInDay('2026-03-18T03:59:00', now)).toBe(false)
  })

  it('a burn at 02:00 AM next morning IS in the current day', () => {
    const now = new Date('2026-03-18T14:00:00Z')
    expect(isBurnInDay('2026-03-19T02:00:00', now)).toBe(true)
  })

  it('a burn at 03:59:59 next morning IS in the current day', () => {
    const now = new Date('2026-03-18T14:00:00Z')
    expect(isBurnInDay('2026-03-19T03:59:59', now)).toBe(true)
  })

  it('a burn at 04:00 next morning is NOT in the current day', () => {
    const now = new Date('2026-03-18T14:00:00Z')
    expect(isBurnInDay('2026-03-19T04:00:00', now)).toBe(false)
  })

  it('when current time is 02:00 AM, belongs to previous day window', () => {
    const now = new Date('2026-03-18T02:00:00Z')
    // At 2 AM on Mar 18, we're in "Mar 17's" day (17 04:00 to 18 03:59)
    expect(isBurnInDay('2026-03-17T10:00:00', now)).toBe(true)
    expect(isBurnInDay('2026-03-18T02:00:00', now)).toBe(true)
    expect(isBurnInDay('2026-03-18T04:00:00', now)).toBe(false)
  })
})
