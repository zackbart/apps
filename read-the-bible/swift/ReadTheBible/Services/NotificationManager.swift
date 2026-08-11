import UserNotifications

final class NotificationManager {
    static let shared = NotificationManager()

    func setEnabled(_ enabled: Bool, hour: Int, timeZone: String = TimeZone.current.identifier) async throws -> Bool {
        let center = UNUserNotificationCenter.current()
        if !enabled {
            center.removePendingNotificationRequests(withIdentifiers: ["daily-reading"])
            return false
        }
        let granted = try await center.requestAuthorization(options: [.alert, .sound, .badge])
        guard granted else { return false }
        let content = UNMutableNotificationContent()
        content.title = "Today’s reading is ready"
        content.body = "Open Read the Bible and pick up where you left off."
        content.sound = .default
        let components = Self.scheduleComponents(hour: hour, timeZone: timeZone)
        let request = UNNotificationRequest(identifier: "daily-reading", content: content, trigger: UNCalendarNotificationTrigger(dateMatching: components, repeats: true))
        try await center.add(request)
        return true
    }

    static func scheduleComponents(hour: Int, timeZone: String) -> DateComponents {
        var components = DateComponents()
        components.calendar = .current
        components.timeZone = TimeZone(identifier: timeZone) ?? .current
        components.hour = hour
        // Without a minute the trigger matches every minute of the hour, and the
        // reader is reminded sixty times.
        components.minute = 0
        return components
    }

    func rescheduleIfEnabled(hour: Int, timeZone: String) async throws {
        guard await isEnabled() else { return }
        _ = try await setEnabled(true, hour: hour, timeZone: timeZone)
    }

    func isEnabled() async -> Bool {
        await withCheckedContinuation { continuation in
            UNUserNotificationCenter.current().getPendingNotificationRequests { requests in
                continuation.resume(returning: requests.contains { $0.identifier == "daily-reading" })
            }
        }
    }

    func sendTest() async throws {
        let center = UNUserNotificationCenter.current()
        let settings = await center.notificationSettings()
        guard settings.authorizationStatus == .authorized || settings.authorizationStatus == .provisional else {
            throw APIError.server("Turn on daily notifications before sending a test.")
        }
        let content = UNMutableNotificationContent()
        content.title = "Test notification"
        content.body = "Read the Bible notifications are working on this device."
        content.sound = .default
        let request = UNNotificationRequest(identifier: "test-notification", content: content, trigger: UNTimeIntervalNotificationTrigger(timeInterval: 1, repeats: false))
        try await center.add(request)
    }
}
