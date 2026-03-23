import Foundation

enum DayBoundary {
    /// Returns the logical date for a given ISO 8601 timestamp.
    /// Meals before 4 AM belong to the previous calendar day.
    static func logicalDay(for isoString: String) -> Date {
        let formatter = ISO8601DateFormatter()
        guard let date = formatter.date(from: isoString) else {
            return Date()
        }
        return logicalDay(for: date)
    }

    static func logicalDay(for date: Date) -> Date {
        let calendar = Calendar.current
        let hour = calendar.component(.hour, from: date)
        let adjustedDate = hour < 4
            ? calendar.date(byAdding: .day, value: -1, to: date)!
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

        if isBeforeFourAM {
            dayStartDate = calendar.date(byAdding: .day, value: -1, to: calendar.startOfDay(for: now))!
            dayEndDate = calendar.startOfDay(for: now)
        } else {
            dayStartDate = calendar.startOfDay(for: now)
            dayEndDate = calendar.date(byAdding: .day, value: 1, to: calendar.startOfDay(for: now))!
        }

        let dateFormatter = DateFormatter()
        dateFormatter.dateFormat = "yyyy-MM-dd"

        let startStr = "\(dateFormatter.string(from: dayStartDate))T04:00:00"
        let endStr = "\(dateFormatter.string(from: dayEndDate))T03:59:59"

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
