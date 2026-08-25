import UserNotifications

final class NotificationManager {
    static let shared = NotificationManager()

    /// `report` is the reader's own decision; a reschedule behind a changed
    /// delivery hour is not one and is not counted as one.
    func setEnabled(_ enabled: Bool, hour: Int, timeZone: String = TimeZone.current.identifier, report: Bool = true) async throws -> Bool {
        let decided = { (outcome: String) in if report { Analytics.track("notifications_changed", ["outcome": outcome]) } }
        let center = UNUserNotificationCenter.current()
        if !enabled {
            center.removePendingNotificationRequests(withIdentifiers: ["daily-reading"])
            decided("disabled")
            return false
        }
        // A reader who said no once is never asked again: requestAuthorization
        // returns false without a prompt, and the switch would slide back with
        // nothing said. Say where the answer can be changed.
        if await center.notificationSettings().authorizationStatus == .denied {
            decided("denied")
            throw APIError.server("Notifications are turned off for Read the Bible. Turn them on in iOS Settings › Notifications.")
        }
        let granted = try await center.requestAuthorization(options: [.alert, .sound, .badge])
        guard granted else { decided("denied"); return false }
        let content = UNMutableNotificationContent()
        content.title = "Today’s reading is ready"
        content.body = "Open Read the Bible and pick up where you left off."
        content.sound = .default
        let components = Self.scheduleComponents(hour: hour, timeZone: timeZone)
        let request = UNNotificationRequest(identifier: "daily-reading", content: content, trigger: UNCalendarNotificationTrigger(dateMatching: components, repeats: true))
        try await center.add(request)
        decided("enabled")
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
        _ = try await setEnabled(true, hour: hour, timeZone: timeZone, report: false)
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
        switch settings.authorizationStatus {
        case .authorized, .provisional, .ephemeral:
            break
        case .denied:
            throw APIError.server("Notifications are turned off for Read the Bible. Turn them on in iOS Settings › Notifications.")
        default:
            throw APIError.server("Turn on daily notifications before sending a test.")
        }
        let content = UNMutableNotificationContent()
        content.title = "Test notification"
        content.body = "Read the Bible notifications are working on this device."
        content.sound = .default
        // Two seconds: long enough for the tap to settle and the row to finish
        // its animation, short enough to still read as an answer to the tap.
        // The identifier is unique so a second tap is a second banner rather
        // than a replacement of the first, still-pending one.
        let request = UNNotificationRequest(identifier: "test-notification-\(UUID().uuidString)", content: content, trigger: UNTimeIntervalNotificationTrigger(timeInterval: 2, repeats: false))
        try await center.add(request)
    }
}
