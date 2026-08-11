import Foundation

enum DayBoundary {
    /// Returns the logical date for a given ISO 8601 timestamp.
    /// Days run midnight to midnight in the device's local timezone.
    static func logicalDay(for isoString: String) -> Date {
        guard let date = parseISO8601(isoString) else {
            // Fallback: return a stable date (start of today) instead of Date()
            // so items with unparseable timestamps still group together
            return Calendar.current.startOfDay(for: Date())
        }
        return logicalDay(for: date)
    }

    /// Parse an ISO 8601 string to a Date, with a stable fallback (start of today).
    static func parseDate(from string: String) -> Date {
        parseISO8601(string) ?? Calendar.current.startOfDay(for: Date())
    }

    // Formatters are expensive to build and these run once per meal per regroup,
    // so each variant is created once. One instance per option set — mutating
    // `formatOptions` on a shared formatter is not safe to interleave.
    private static let internetDateTimeFormatter = makeISO8601([.withInternetDateTime])
    private static let fractionalSecondsFormatter = makeISO8601([.withInternetDateTime, .withFractionalSeconds])
    private static let noTimeZoneFormatter = makeISO8601([.withFullDate, .withFullTime])
    private static let naiveFormatter: DateFormatter = {
        let formatter = DateFormatter()
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "yyyy-MM-dd'T'HH:mm:ss"
        formatter.timeZone = TimeZone(identifier: "UTC")
        return formatter
    }()

    private static func makeISO8601(_ options: ISO8601DateFormatter.Options) -> ISO8601DateFormatter {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = options
        return formatter
    }

    /// Parse ISO 8601 strings with multiple format support.
    /// Handles "2026-03-24T13:30:00Z", "2026-03-24T13:30:00+00:00",
    /// and "2026-03-24T13:30:00" (no timezone).
    private static func parseISO8601(_ string: String) -> Date? {
        // Full format first (includes timezone Z or +00:00), then fractional seconds,
        // then no timezone (treated as UTC), then flexible parsing as a last resort.
        if let date = internetDateTimeFormatter.date(from: string) { return date }
        if let date = fractionalSecondsFormatter.date(from: string) { return date }
        if let date = noTimeZoneFormatter.date(from: string) { return date }
        return naiveFormatter.date(from: string)
    }

    static func logicalDay(for date: Date) -> Date {
        Calendar.current.startOfDay(for: date)
    }

    /// Local calendar day for a server-assigned "yyyy-MM-dd" key (e.g. `consumedDate`).
    static func localDay(fromDateKey key: String?) -> Date? {
        guard let key, let date = dateKeyFormatter().date(from: key) else { return nil }
        return Calendar.current.startOfDay(for: date)
    }

    /// The "yyyy-MM-dd" key for a date in the device's timezone — the same bucket
    /// the server assigns to `consumedDate`.
    static func localDateKey(for date: Date) -> String {
        dateKeyFormatter().string(from: date)
    }

    /// UTC ISO 8601 string for a date, the format the API accepts for `consumedAt`.
    static func isoString(from date: Date) -> String {
        internetDateTimeFormatter.string(from: date)
    }

    /// Day-key formatter, rebuilt only when the device timezone changes (travel), so
    /// the common path is a cache hit.
    private static var cachedDateKeyFormatter: (formatter: DateFormatter, timeZone: TimeZone)?

    private static func dateKeyFormatter() -> DateFormatter {
        let timeZone = TimeZone.current
        if let cached = cachedDateKeyFormatter, cached.timeZone == timeZone {
            return cached.formatter
        }
        let formatter = DateFormatter()
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = timeZone
        formatter.dateFormat = "yyyy-MM-dd"
        cachedDateKeyFormatter = (formatter, timeZone)
        return formatter
    }

    /// Returns the start and end ISO strings for the current logical day's query window.
    /// Computes local midnight boundaries and converts to UTC ISO strings with .000Z suffix
    /// so that string comparison works correctly against createdAt values (UTC ISO 8601).
    static func todayQueryRange() -> (start: String, end: String) {
        let calendar = Calendar.current
        let now = Date()
        let startOfToday = calendar.startOfDay(for: now)
        let startOfTomorrow = calendar.date(byAdding: .day, value: 1, to: startOfToday)!

        return (
            fractionalSecondsFormatter.string(from: startOfToday),
            fractionalSecondsFormatter.string(from: startOfTomorrow)
        )
    }

    private static let dayLabelFormatter: DateFormatter = {
        let formatter = DateFormatter()
        formatter.dateFormat = "EEEE, MMM d"
        return formatter
    }()

    /// Formats a logical day for display.
    static func displayString(for date: Date) -> String {
        let calendar = Calendar.current
        if calendar.isDateInToday(date) {
            return "Today"
        } else if calendar.isDateInYesterday(date) {
            return "Yesterday"
        } else {
            return dayLabelFormatter.string(from: date)
        }
    }
}
