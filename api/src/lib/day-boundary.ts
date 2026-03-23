export function getDayRange(): { start: string; end: string } {
  const tz = process.env['TIMEZONE'] ?? 'UTC'
  const now = new Date()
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
    start: `${dayStartDate}T04:00:00`,
    end: `${dayEndDate}T03:59:59`,
  }
}
