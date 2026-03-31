import Foundation

enum DayBoundary {
    /// Returns the logical date for a given ISO 8601 timestamp.
    /// Meals before 4 AM belong to the previous calendar day.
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

    /// Parse ISO 8601 strings with multiple format support.
    /// Handles "2026-03-24T13:30:00Z", "2026-03-24T13:30:00+00:00",
    /// and "2026-03-24T13:30:00" (no timezone).
    private static func parseISO8601(_ string: String) -> Date? {
        let formatter = ISO8601DateFormatter()
        // Try with full format first (includes timezone Z or +00:00)
        formatter.formatOptions = [.withInternetDateTime]
        if let date = formatter.date(from: string) { return date }
        // Try with fractional seconds
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let date = formatter.date(from: string) { return date }
        // Try without timezone (treat as UTC)
        formatter.formatOptions = [.withFullDate, .withFullTime]
        if let date = formatter.date(from: string) { return date }
        // Last resort — DateFormatter with flexible parsing
        let df = DateFormatter()
        df.dateFormat = "yyyy-MM-dd'T'HH:mm:ss"
        df.timeZone = TimeZone(identifier: "UTC")
        return df.date(from: string)
    }

    static func logicalDay(for date: Date) -> Date {
        let calendar = Calendar.current
        let hour = calendar.component(.hour, from: date)
        let adjustedDate = hour < 4
            ? (calendar.date(byAdding: .day, value: -1, to: date) ?? date)
            : date
        return calendar.startOfDay(for: adjustedDate)
    }

    /// Returns the start and end ISO strings for the current logical day's query window.
    /// Uses the device's local timezone (matching the server's TIMEZONE env var intent).
    static func todayQueryRange() -> (start: String, end: String) {
        let now = Date()
        let calendar = Calendar.current
        let hour = calendar.component(.hour, from: now)
        let isBeforeFourAM = hour < 4

        let dayStartDate: Date
        let dayEndDate: Date

        let startOfToday = calendar.startOfDay(for: now)
        if isBeforeFourAM {
            dayStartDate = calendar.date(byAdding: .day, value: -1, to: startOfToday) ?? startOfToday
            dayEndDate = startOfToday
        } else {
            dayStartDate = startOfToday
            dayEndDate = calendar.date(byAdding: .day, value: 1, to: startOfToday) ?? startOfToday
        }

        let dateFormatter = DateFormatter()
        dateFormatter.dateFormat = "yyyy-MM-dd"

        let startStr = "\(dateFormatter.string(from: dayStartDate))T04:00:00"
        // Use T04:00:00 as exclusive upper bound (compared with <, not <=)
        let endStr = "\(dateFormatter.string(from: dayEndDate))T04:00:00"

        return (startStr, endStr)
    }

    /// Formats a logical day for display.
    static func displayString(for date: Date) -> String {
        let calendar = Calendar.current
        if calendar.isDateInToday(date) {
            return "Today"
        } else if calendar.isDateInYesterday(date) {
            return "Yesterday"
        } else {
            let formatter = DateFormatter()
            formatter.dateFormat = "EEEE, MMM d"
            return formatter.string(from: date)
        }
    }
}
