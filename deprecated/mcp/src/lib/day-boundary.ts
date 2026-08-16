/** Get the logical date (YYYY-MM-DD) for a given ISO timestamp in the given timezone. */
export function getLogicalDate(isoTimestamp: string, tz?: string): string {
  const timezone = tz ?? process.env['TIMEZONE'] ?? 'UTC'
  return new Date(isoTimestamp).toLocaleDateString('en-CA', { timeZone: timezone })
}

/** Get the UTC ISO string boundaries for today's midnight-to-midnight range in the given timezone. */
export function getDayRange(tz?: string): { start: string; end: string } {
  const timezone = tz ?? process.env['TIMEZONE'] ?? 'UTC'
  const now = new Date()

  const todayDate = now.toLocaleDateString('en-CA', { timeZone: timezone })
  const tomorrowDate = new Date(now.getTime() + 86400000).toLocaleDateString('en-CA', { timeZone: timezone })

  function localMidnightToUTC(dateStr: string): Date {
    const noonUTC = new Date(`${dateStr}T12:00:00.000Z`)
    const tzHour = parseInt(
      noonUTC.toLocaleTimeString('en-GB', { timeZone: timezone, hour12: false }).slice(0, 2),
    )
    const tzMinute = parseInt(
      noonUTC.toLocaleTimeString('en-GB', { timeZone: timezone, hour12: false }).slice(3, 5),
    )
    const offsetMs = (12 * 60 + 0 - (tzHour * 60 + tzMinute)) * 60 * 1000
    return new Date(noonUTC.getTime() - 12 * 60 * 60 * 1000 + offsetMs)
  }

  const start = localMidnightToUTC(todayDate)
  const end = localMidnightToUTC(tomorrowDate)

  return {
    start: start.toISOString(),
    end: end.toISOString(),
  }
}
