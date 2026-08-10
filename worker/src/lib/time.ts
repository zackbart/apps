export function getTimezone(value: string | undefined, fallback: string): string {
  const timezone = value?.trim() || fallback
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone }).format()
    return timezone
  } catch {
    return fallback
  }
}

export function getLogicalDate(isoTimestamp: string, timezone: string): string {
  return new Date(isoTimestamp).toLocaleDateString('en-CA', { timeZone: timezone })
}

export function getDayRange(timezone: string, now = new Date()): { date: string; start: string; end: string } {
  const date = now.toLocaleDateString('en-CA', { timeZone: timezone })
  const tomorrow = new Date(`${date}T12:00:00.000Z`)
  tomorrow.setUTCDate(tomorrow.getUTCDate() + 1)
  const nextDate = tomorrow.toISOString().slice(0, 10)
  return { date, start: localMidnightToUtc(date, timezone), end: localMidnightToUtc(nextDate, timezone) }
}

function localMidnightToUtc(date: string, timezone: string): string {
  const noonUtc = new Date(`${date}T12:00:00.000Z`)
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(noonUtc)
  const value = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((part) => part.type === type)?.value ?? 0)
  const localAtNoon = value('hour') * 60 + value('minute') + value('second') / 60
  const offsetMs = (12 * 60 - localAtNoon) * 60_000
  return new Date(noonUtc.getTime() - 12 * 60 * 60_000 + offsetMs).toISOString()
}
