export function validTimezone(value: string | null | undefined): string | null {
  const timezone = value?.trim()
  if (!timezone) return null
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone }).format()
    return timezone
  } catch {
    return null
  }
}

export function getTimezone(value: string | undefined, fallback: string): string {
  return validTimezone(value) ?? fallback
}

// Resolution order: X-Timezone header > stored user timezone > DEFAULT_TIMEZONE.
// A valid header also refreshes the stored value, so header-less channels
// Header-less channels inherit the timezone the app last reported.
export async function resolveTimezone(
  db: D1Database,
  userId: string,
  header: string | undefined,
  fallback: string,
): Promise<string> {
  const row = await db.prepare('SELECT timezone FROM user_settings WHERE user_id = ?')
    .bind(userId).first<{ timezone: string | null }>()
  const stored = validTimezone(row?.timezone)
  const fromHeader = validTimezone(header)
  if (fromHeader) {
    if (fromHeader !== stored) {
      await db.prepare(
        `INSERT INTO user_settings (user_id, timezone, updated_at, data_json) VALUES (?, ?, ?, '{}')
         ON CONFLICT(user_id) DO UPDATE SET timezone = excluded.timezone, updated_at = excluded.updated_at`,
      ).bind(userId, fromHeader, new Date().toISOString()).run()
    }
    return fromHeader
  }
  return stored ?? fallback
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

// Zone offset at a specific instant: local wall clock read as UTC, minus the
// instant itself.
function offsetMsAt(instant: number, timezone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(instant))
  const value = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((part) => part.type === type)?.value ?? 0)
  const wallClock = Date.UTC(value('year'), value('month') - 1, value('day'), value('hour') % 24, value('minute'), value('second'))
  return wallClock - instant
}

// The offset is re-derived at the candidate instant, not at local noon, so a
// DST-transition day lands on the right hour. Two passes converge for real
// zones because midnight and its candidate never straddle two transitions.
// Where the zone springs forward at midnight (Havana, Santiago) local midnight
// does not exist: the candidate still reads as the previous day, so the day
// starts at the first local time that does exist.
function localMidnightToUtc(date: string, timezone: string): string {
  const wallClock = Date.parse(`${date}T00:00:00.000Z`)
  const firstPass = wallClock - offsetMsAt(wallClock, timezone)
  const candidate = wallClock - offsetMsAt(firstPass, timezone)
  const skipped = wallClock - (candidate + offsetMsAt(candidate, timezone))
  return new Date(skipped > 0 ? candidate + skipped : candidate).toISOString()
}
