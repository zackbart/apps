import Foundation
import PostHog

/// Product analytics. The server says who the reader is — a derived id, never
/// the cookie — and which project events belong to; until it has, events wait
/// in memory. Everything here is best-effort and off the reading's path.
@MainActor
enum Analytics {
    private static let storageKey = "analyticsConfig"
    private static let maxPending = 50
    private static var current: AnalyticsConfig?
    private static var started = false
    private static var pending: [(event: String, properties: [String: Any])] = []

    /// At launch, from whatever the last bootstrap said, so the SDK's own
    /// lifecycle events (installed, opened, backgrounded) count from the first
    /// frame rather than from the first successful request.
    static func start() {
        guard let data = UserDefaults.standard.data(forKey: storageKey),
              let config = try? JSONDecoder().decode(AnalyticsConfig.self, from: data) else { return }
        configure(config)
    }

    /// Hand over what the server said. Safe to call repeatedly: the same
    /// reader is a no-op, a different reader on the same device (a profile
    /// link, a taken address) starts a fresh identity so two people never merge.
    static func configure(_ config: AnalyticsConfig?, email: String? = nil) {
        guard let config else { return }
        if let data = try? JSONEncoder().encode(config) { UserDefaults.standard.set(data, forKey: storageKey) }
        guard let key = config.key, !key.isEmpty else {
            current = config
            pending.removeAll()
            return
        }
        if !started {
            let host = APIClient.shared.baseURL.appending(path: "ph").absoluteString
            let posthog = PostHogConfig(apiKey: key, host: host)
            posthog.captureApplicationLifecycleEvents = true
            // Explicit events only: no screen names, no taps, no replay.
            posthog.captureScreenViews = false
            posthog.captureElementInteractions = false
            posthog.sessionReplay = false
            posthog.preloadFeatureFlags = false
            PostHogSDK.shared.setup(posthog)
            started = true
        }
        let changed = current != nil && current?.id != config.id
        if changed { PostHogSDK.shared.reset() }
        let info = Bundle.main.infoDictionary
        PostHogSDK.shared.register([
            "surface": "ios",
            "environment": config.environment,
            "app_build": info?["CFBundleVersion"] as? String ?? "unknown",
            "app_version": info?["CFBundleShortVersionString"] as? String ?? "unknown",
        ])
        let personProperties: [String: Any]? = email.map { ["email": $0] }
        if current?.id != config.id {
            PostHogSDK.shared.identify(config.id, userProperties: personProperties)
        } else if let personProperties {
            PostHogSDK.shared.setPersonProperties(userPropertiesToSet: personProperties)
        }
        current = config
        flush()
    }

    nonisolated static func track(_ event: String, _ properties: [String: Any] = [:]) {
        Task { @MainActor in record(event, properties) }
    }

    private static func record(_ event: String, _ properties: [String: Any]) {
        if started {
            PostHogSDK.shared.capture(event, properties: properties)
        } else if current == nil {
            pending.append((event, properties))
            if pending.count > maxPending { pending.removeFirst() }
        }
    }

    private static func flush() {
        let queued = pending
        pending.removeAll()
        for item in queued { PostHogSDK.shared.capture(item.event, properties: item.properties) }
    }
}
