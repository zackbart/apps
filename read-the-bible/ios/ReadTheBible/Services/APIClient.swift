import Foundation

enum APIError: LocalizedError {
    case invalidResponse
    case server(String)
    case conflict(String)

    var errorDescription: String? {
        switch self {
        case .invalidResponse: "The server returned an invalid response."
        case .server(let message), .conflict(let message): message
        }
    }
}

final class APIClient {
    static let shared = APIClient()
    let baseURL = URL(string: "https://readthebible.nyc")!
    private let session: URLSession
    private let decoder = JSONDecoder()
    private let encoder = JSONEncoder()
    @MainActor private var earlyBootstrap: Task<Bootstrap, Error>?

    private init() {
        let configuration = URLSessionConfiguration.default
        configuration.httpCookieStorage = .shared
        configuration.httpShouldSetCookies = true
        configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
        // The device snapshot is the offline authority, so the request only has
        // to fail inside human patience for the reader to get yesterday's page.
        configuration.timeoutIntervalForRequest = 10
        session = URLSession(configuration: configuration)
    }

    /// The device snapshot, decoded off the main actor. No network.
    func cachedBootstrap() async -> Bootstrap? {
        await Task.detached(priority: .userInitiated) { OfflineStore.shared.currentBootstrap() }.value
    }

    func freshBootstrap() async throws -> Bootstrap {
        do {
            let value: Bootstrap = try await get("/api/bootstrap")
            OfflineStore.shared.save(value)
            await Analytics.configure(value.analytics, email: value.profile.email)
            prefetchTomorrow(after: value)
            return value
        } catch {
            if let cached = await cachedBootstrap() { return cached }
            throw error
        }
    }

    /// For callers that must have the server's answer rather than the device's.
    func bootstrap() async throws -> Bootstrap { try await freshBootstrap() }

    /// Started at scene connect, before there is a view to render it into, and
    /// taken once by the first reload.
    @MainActor func startEarlyBootstrap() {
        guard earlyBootstrap == nil else { return }
        earlyBootstrap = Task { try await self.freshBootstrap() }
    }

    @MainActor func takeEarlyBootstrap() -> Task<Bootstrap, Error>? {
        defer { earlyBootstrap = nil }
        return earlyBootstrap
    }

    /// Tomorrow, while today is being read, so the rollover has a page already.
    private func prefetchTomorrow(after bootstrap: Bootstrap) {
        guard bootstrap.plan?.pacing != "manual" else { return }
        guard let tomorrow = OfflineStore.adding(days: 1, to: bootstrap.date) else { return }
        Task(priority: .utility) { [weak self] in
            guard let self else { return }
            if let cached = OfflineStore.shared.snapshot(for: tomorrow),
               cached.profile.translationPreference == bootstrap.profile.translationPreference,
               cached.translation.id == bootstrap.translation.id,
               cached.planRevision == bootstrap.planRevision,
               cached.plan?.id == bootstrap.plan?.id { return }
            guard let payload = try? await self.readings(date: tomorrow), payload.date == tomorrow else { return }
            OfflineStore.shared.saveSnapshot(OfflineStore.shared.makeBootstrap(payload, profile: bootstrap.profile))
        }
    }

    func readings(translation: String? = nil, date: String? = nil) async throws -> ReadingsPayload {
        var query: [String] = []
        if let translation { query.append("translation=\(translation.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? translation)") }
        if let date { query.append("date=\(date.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? date)") }
        let path = "/api/readings" + (query.isEmpty ? "" : "?" + query.joined(separator: "&"))
        do { return try await get(path) }
        catch {
            if date != nil { throw error }
            if let translation, let cached = OfflineStore.shared.bootstrap?.readingsPayload,
               let offline = try? DownloadManager.shared.offlinePayload(from: cached, translation: translation) { return offline }
            throw error
        }
    }

    func profile() async throws -> Profile {
        let profile: Profile = try await get("/api/profile")
        await Analytics.configure(profile.analytics, email: profile.email)
        return profile
    }

    func restore(readerID: String) async throws {
        var request = URLRequest(url: baseURL.appending(path: "/r/\(readerID)"))
        request.httpMethod = "GET"
        let (_, response) = try await session.data(for: request)
        guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw APIError.server("That profile link could not be opened.") }
        Analytics.track("profile_restored")
        OfflineStore.shared.clear()
    }

    /// What `/api/profile` did with an address. `existing` means the address
    /// already belonged to a reader: the server answered by setting this
    /// device's cookie to *that* reader and merged nothing — their plan, their
    /// place, and every preference are the state from here on, and whatever was
    /// on this device a moment ago is another reader's. `account` is that
    /// reader, read back fresh so the app can say what it loaded.
    struct AdoptedIdentity {
        let existing: Bool
        let account: Bootstrap?
    }

    /// Saves the address, and follows the identity wherever it lands. The
    /// device snapshot goes either way: on the taken-address branch it belongs
    /// to somebody else, and on the new-address branch the server has just
    /// rebased the reader's time zone under it.
    func adoptIdentity(email: String, timeZone: String) async throws -> AdoptedIdentity {
        let message: APIMessage = try await send("/api/profile", method: "POST", body: ["email": email, "timeZone": timeZone])
        Analytics.track("email_saved", ["existing": message.existing == true])
        OfflineStore.shared.clear()
        guard message.existing == true else { return AdoptedIdentity(existing: false, account: nil) }
        return AdoptedIdentity(existing: true, account: try await freshBootstrap())
    }

    func savePreference(font: ReadingFont? = nil, translation: String? = nil) async throws {
        var body: [String: Any] = [:]
        if let font { body["fontPreference"] = font.rawValue }
        if let translation { body["translationPreference"] = translation }
        let _: APIMessage = try await send("/api/profile/preferences", method: "PUT", body: body)
        var saved: [String: Any] = [:]
        if let font { saved["font"] = font.rawValue }
        if let translation { saved["translation"] = translation }
        Analytics.track("preference_saved", saved)
    }

    func saveSchedule(hour: Int, timeZone: String) async throws {
        let _: APIMessage = try await send("/api/profile/schedule", method: "PUT", body: ["deliveryHour": hour, "timeZone": timeZone])
        Analytics.track("schedule_saved", ["hour": hour])
    }

    func saveEmail(enabled: Bool, content: String) async throws {
        let _: APIMessage = try await send("/api/profile/email", method: "PUT", body: ["enabled": enabled, "contentPreference": content])
        Analytics.track("email_delivery_saved", ["enabled": enabled, "content": content])
    }

    func saveKindle(addresses: [String], enabled: Bool, confirmed: Bool) async throws {
        let _: APIMessage = try await send("/api/profile/kindle", method: "PUT", body: Self.kindleBody(addresses: addresses, enabled: enabled, confirmed: confirmed))
        Analytics.track("kindle_saved", ["enabled": enabled, "addresses": addresses.count])
    }

    static func kindleBody(addresses: [String], enabled: Bool, confirmed: Bool) -> [String: Any] {
        ["kindleAddresses": addresses, "enabled": enabled, "senderConfirmed": confirmed]
    }

    func sendKindleTest() async throws -> APIMessage {
        try await send("/api/profile/kindle/test", method: "POST", body: [:])
    }

    func saveOnboarding(_ answer: String) async throws {
        let _: APIMessage = try await send("/api/onboarding", method: "POST", body: ["answer": answer])
        Analytics.track(answer == "seen" ? "onboarding_shown" : "onboarding_finished", ["answer": answer])
    }

    func switchPlan(to planID: String, current: String?, revision: Int) async throws {
        let expected: Any = current.map { $0 as Any } ?? NSNull()
        let _: APIMessage = try await send("/api/profile/plan", method: "PUT", body: ["planId": planID, "expectedPlanId": expected, "revision": revision])
        Analytics.track("plan_switched", ["plan": planID])
    }

    func adjustProgress(days: Int, planID: String, revision: Int) async throws -> ReadingsPayload {
        let payload: ReadingsPayload = try await send("/api/profile/progress", method: "PUT", body: ["days": days, "planId": planID, "revision": revision])
        Analytics.track("place_shifted", ["plan": planID, "days": days])
        return payload
    }

    func saveChecklistPacing(_ pacing: String, planID: String, revision: Int) async throws -> ReadingsPayload {
        let payload: ReadingsPayload = try await send(
            "/api/profile/checklist", method: "PUT",
            body: ["pacing": pacing, "planId": planID, "revision": revision]
        )
        Analytics.track(pacing == "manual" ? "checklist_entered" : "checklist_left", ["plan": planID])
        return payload
    }

    func saveChecklistCheck(_ item: PendingChecklistCheck) async throws -> ChecklistMutation {
        let payload: ChecklistMutation = try await send(
            "/api/profile/checklist/check", method: "PUT",
            body: [
                "planId": item.planId, "set": item.set, "trackId": item.key.trackId,
                "position": item.key.position, "bookCode": item.key.bookCode,
                "chapter": item.key.chapter, "checked": item.checked,
            ]
        )
        return payload
    }

    func advanceChecklist(planID: String, revision: Int, requestID: String) async throws -> ReadingsPayload {
        let payload: ReadingsPayload = try await send(
            "/api/profile/checklist/advance", method: "PUT",
            body: ["planId": planID, "revision": revision, "requestId": requestID]
        )
        Analytics.track("set_advanced", ["plan": planID, "set": payload.checklist?.set ?? 0])
        return payload
    }

    func savePositions(_ positions: [String: Int], planID: String, revision: Int) async throws {
        let _: APIMessage = try await send("/api/profile/positions", method: "PUT", body: ["positions": positions, "planId": planID, "revision": revision])
        Analytics.track("positions_saved", ["plan": planID])
    }

    func restartPlan(_ planID: String, revision: Int, requestID: String) async throws {
        let _: APIMessage = try await send("/api/profile/plan/restart", method: "PUT", body: ["planId": planID, "revision": revision, "requestId": requestID])
        Analytics.track("plan_restarted", ["plan": planID])
    }

    func finishPlan(_ planID: String, revision: Int, requestID: String) async throws {
        let _: APIMessage = try await send("/api/profile/plan/finish", method: "PUT", body: ["planId": planID, "revision": revision, "requestId": requestID])
        Analytics.track("plan_finished", ["plan": planID])
    }

    func absoluteURL(for path: String) -> URL? {
        if let absolute = URL(string: path), absolute.scheme != nil { return absolute }
        return URL(string: path, relativeTo: baseURL)?.absoluteURL
    }

    private func get<T: Decodable>(_ path: String) async throws -> T {
        var request = URLRequest(url: absoluteURL(for: path)!)
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        return try await perform(request)
    }

    private func send<T: Decodable>(_ path: String, method: String, body: [String: Any]) async throws -> T {
        var request = URLRequest(url: absoluteURL(for: path)!)
        request.httpMethod = method
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.httpBody = try JSONSerialization.data(withJSONObject: body)
        return try await perform(request)
    }

    private func perform<T: Decodable>(_ request: URLRequest) async throws -> T {
        let (data, response) = try await session.data(for: request)
        guard let http = response as? HTTPURLResponse else { throw APIError.invalidResponse }
        guard (200..<300).contains(http.statusCode) else {
            let message = (try? decoder.decode(APIMessage.self, from: data).error) ?? "That could not be saved. Check your connection and try again."
            if http.statusCode == 409 { throw APIError.conflict(message) }
            throw APIError.server(message)
        }
        return try decoder.decode(T.self, from: data)
    }

    func cancelAllRequests() {
        session.getAllTasks { tasks in tasks.forEach { $0.cancel() } }
    }
}
