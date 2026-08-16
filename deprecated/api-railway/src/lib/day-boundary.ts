/** Get the logical date (YYYY-MM-DD) for a given ISO timestamp in the given timezone. */
export function getLogicalDate(isoTimestamp: string, tz?: string): string {
  const timezone = tz ?? process.env['TIMEZONE'] ?? 'UTC'
  return new Date(isoTimestamp).toLocaleDateString('en-CA', { timeZone: timezone })
}

/** Get the UTC ISO string boundaries for today's midnight-to-midnight range in the given timezone. */
export function getDayRange(tz?: string): { start: string; end: string } {
  const timezone = tz ?? process.env['TIMEZONE'] ?? 'UTC'
  const now = new Date()

  // Get today's and tomorrow's date strings in the target timezone
  const todayDate = now.toLocaleDateString('en-CA', { timeZone: timezone })
  const tomorrowDate = new Date(now.getTime() + 86400000).toLocaleDateString('en-CA', { timeZone: timezone })

  function localMidnightToUTC(dateStr: string): Date {
    // Create a reference Date at noon UTC on that date to avoid DST edge cases
    const noonUTC = new Date(`${dateStr}T12:00:00.000Z`)
    // Find the UTC hour that corresponds to midnight in the target timezone
    // by comparing the timezone's hour at noon UTC vs 12 (noon)
    const tzHour = parseInt(
      noonUTC.toLocaleTimeString('en-GB', { timeZone: timezone, hour12: false }).slice(0, 2),
    )
    const tzMinute = parseInt(
      noonUTC.toLocaleTimeString('en-GB', { timeZone: timezone, hour12: false }).slice(3, 5),
    )
    // Offset in ms: how far UTC noon is from local noon
    const offsetMs = (12 * 60 + 0 - (tzHour * 60 + tzMinute)) * 60 * 1000
    // UTC midnight = UTC noon - 12h + offset
    return new Date(noonUTC.getTime() - 12 * 60 * 60 * 1000 + offsetMs)
  }

  const start = localMidnightToUTC(todayDate)
  const end = localMidnightToUTC(tomorrowDate)

  return {
    start: start.toISOString(),
    end: end.toISOString(),
  }
}
