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

    private init() {
        let configuration = URLSessionConfiguration.default
        configuration.httpCookieStorage = .shared
        configuration.httpShouldSetCookies = true
        configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
        configuration.timeoutIntervalForRequest = 30
        session = URLSession(configuration: configuration)
    }

    func bootstrap() async throws -> Bootstrap {
        do {
            let value: Bootstrap = try await get("/api/bootstrap")
            OfflineStore.shared.save(value)
            return value
        } catch {
            if let cached = await Task.detached(priority: .userInitiated, operation: {
                OfflineStore.shared.currentBootstrap()
            }).value { return cached }
            throw error
        }
    }

    func readings(translation: String? = nil) async throws -> ReadingsPayload {
        var path = "/api/readings"
        if let translation { path += "?translation=\(translation.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? translation)" }
        do { return try await get(path) }
        catch {
            if let translation, let cached = OfflineStore.shared.bootstrap?.readingsPayload,
               let offline = try? DownloadManager.shared.offlinePayload(from: cached, translation: translation) { return offline }
            throw error
        }
    }

    func profile() async throws -> Profile { try await get("/api/profile") }

    func restore(readerID: String) async throws {
        var request = URLRequest(url: baseURL.appending(path: "/r/\(readerID)"))
        request.httpMethod = "GET"
        let (_, response) = try await session.data(for: request)
        guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw APIError.server("That profile link could not be opened.") }
        OfflineStore.shared.clear()
    }

    func saveIdentity(email: String, timeZone: String) async throws -> APIMessage {
        try await send("/api/profile", method: "POST", body: ["email": email, "timeZone": timeZone])
    }

    func savePreference(font: ReadingFont? = nil, translation: String? = nil) async throws {
        var body: [String: Any] = [:]
        if let font { body["fontPreference"] = font.rawValue }
        if let translation { body["translationPreference"] = translation }
        let _: APIMessage = try await send("/api/profile/preferences", method: "PUT", body: body)
    }

    func saveSchedule(hour: Int, timeZone: String) async throws {
        let _: APIMessage = try await send("/api/profile/schedule", method: "PUT", body: ["deliveryHour": hour, "timeZone": timeZone])
    }

    func saveEmail(enabled: Bool, content: String) async throws {
        let _: APIMessage = try await send("/api/profile/email", method: "PUT", body: ["enabled": enabled, "contentPreference": content])
    }

    func saveKindle(addresses: [String], enabled: Bool, confirmed: Bool) async throws {
        let _: APIMessage = try await send("/api/profile/kindle", method: "PUT", body: Self.kindleBody(addresses: addresses, enabled: enabled, confirmed: confirmed))
    }

    static func kindleBody(addresses: [String], enabled: Bool, confirmed: Bool) -> [String: Any] {
        ["kindleAddresses": addresses, "enabled": enabled, "senderConfirmed": confirmed]
    }

    func sendKindleTest() async throws -> APIMessage {
        try await send("/api/profile/kindle/test", method: "POST", body: [:])
    }

    func saveOnboarding(_ answer: String) async throws {
        let _: APIMessage = try await send("/api/onboarding", method: "POST", body: ["answer": answer])
    }

    func switchPlan(to planID: String, current: String?, revision: Int) async throws {
        let expected: Any = current.map { $0 as Any } ?? NSNull()
        let _: APIMessage = try await send("/api/profile/plan", method: "PUT", body: ["planId": planID, "expectedPlanId": expected, "revision": revision])
    }

    func adjustProgress(days: Int, planID: String, revision: Int) async throws -> ReadingsPayload {
        try await send("/api/profile/progress", method: "PUT", body: ["days": days, "planId": planID, "revision": revision])
    }

    func savePositions(_ positions: [String: Int], planID: String, revision: Int) async throws {
        let _: APIMessage = try await send("/api/profile/positions", method: "PUT", body: ["positions": positions, "planId": planID, "revision": revision])
    }

    func restartPlan(_ planID: String, revision: Int, requestID: String) async throws {
        let _: APIMessage = try await send("/api/profile/plan/restart", method: "PUT", body: ["planId": planID, "revision": revision, "requestId": requestID])
    }

    func finishPlan(_ planID: String, revision: Int, requestID: String) async throws {
        let _: APIMessage = try await send("/api/profile/plan/finish", method: "PUT", body: ["planId": planID, "revision": revision, "requestId": requestID])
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
