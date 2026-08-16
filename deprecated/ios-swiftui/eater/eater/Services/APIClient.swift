import Foundation
import FirebaseAuth

enum APIClientError: LocalizedError {
    case notSignedIn
    case invalidURL
    case invalidResponse
    /// The row is gone server-side. Broken out from `.server` because callers act on
    /// it — a deleted meal or an already-resolved draft is stale local state, not a
    /// failure to report.
    case notFound(String)
    case server(String)

    var errorDescription: String? {
        switch self {
        case .notSignedIn: return "Please sign in again."
        case .invalidURL, .invalidResponse: return "The service returned an invalid response."
        case .notFound(let message), .server(let message): return message
        }
    }
}

enum APIClient {
    private struct ErrorResponse: Decodable { let error: String? }

    /// Our own session so URLSession's shared cache never persists an authenticated
    /// response to disk. Revalidation is handled explicitly by `ETagCache`.
    private static let session: URLSession = {
        let configuration = URLSessionConfiguration.default
        configuration.urlCache = nil
        return URLSession(configuration: configuration)
    }()

    /// Drop every cached response body. Call on sign-out.
    static func clearCache() {
        ETagCache.shared.removeAll()
    }

    static func get<T: Decodable>(_ path: String, as type: T.Type = T.self) async throws -> T {
        try await request(path, method: "GET", body: nil, as: type)
    }

    static func send<T: Decodable, Body: Encodable>(
        _ path: String,
        method: String = "POST",
        body: Body,
        as type: T.Type = T.self,
        timeout: TimeInterval = 30
    ) async throws -> T {
        let data = try JSONEncoder().encode(body)
        return try await request(path, method: method, body: data, as: type, timeout: timeout)
    }

    static func sendJSON<T: Decodable>(
        _ path: String,
        method: String = "POST",
        body: [String: Any],
        as type: T.Type = T.self,
        timeout: TimeInterval = 30
    ) async throws -> T {
        // Identity is pinned *before* the encode suspends. Base64-ing a photo takes long
        // enough to straddle a sign-out or account switch, and a body built for one
        // account must never go out signed as another.
        guard let user = Auth.auth().currentUser else { throw APIClientError.notSignedIn }
        let data = try await encode(body)
        guard Auth.auth().currentUser?.uid == user.uid else { throw APIClientError.notSignedIn }
        return try await request(path, method: method, body: data, as: type, timeout: timeout, user: user)
    }

    static func delete(_ path: String, timeout: TimeInterval = 30) async throws {
        let _: EmptyResponse = try await request(path, method: "DELETE", body: nil, as: EmptyResponse.self, timeout: timeout)
    }

    /// Serialize off the main actor. This type is main-actor isolated (the target
    /// defaults to `MainActor`), and a meal body carries an embedded base64 image —
    /// megabytes of copying that the UI must not be blocked on.
    private static func encode(_ body: [String: Any]) async throws -> Data {
        // Mirrored into a value-only tree first, so what crosses the isolation boundary
        // is genuinely `Sendable` rather than an `[String: Any]` waved past the check.
        guard let payload = JSONBody(body) else {
            // A shape the mirror doesn't cover still gets encoded — just here.
            return try JSONSerialization.data(withJSONObject: body)
        }
        return try await Task.detached(priority: .userInitiated) {
            try JSONEncoder().encode(payload)
        }.value
    }

    private static func request<T: Decodable>(
        _ path: String,
        method: String,
        body: Data?,
        as type: T.Type,
        timeout: TimeInterval = 30,
        user: User? = nil
    ) async throws -> T {
        // `user` is passed in when the caller already pinned the account (see sendJSON);
        // the token and the cache key must both belong to that same identity.
        guard let user = user ?? Auth.auth().currentUser else { throw APIClientError.notSignedIn }
        guard let url = URL(string: path, relativeTo: URL(string: Config.apiBaseURL)) else {
            throw APIClientError.invalidURL
        }
        let token = try await user.getIDToken()
        var request = URLRequest(url: url)
        request.httpMethod = method
        request.httpBody = body
        request.timeoutInterval = timeout
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        request.setValue(TimeZone.current.identifier, forHTTPHeaderField: "X-Timezone")
        if body != nil { request.setValue("application/json", forHTTPHeaderField: "Content-Type") }

        // Conditional GET: revalidate what we already hold instead of re-downloading it.
        // Transparent to callers — a 304 is decoded from the cached body. Endpoints that
        // send no ETag simply never populate the cache.
        let cacheKey = method == "GET" ? ETagCache.key(userId: user.uid, url: url) : nil
        let cached = cacheKey.flatMap { ETagCache.shared.entry(for: $0) }
        if let cached { request.setValue(cached.etag, forHTTPHeaderField: "If-None-Match") }

        let (data, response) = try await session.data(for: request)
        guard let http = response as? HTTPURLResponse else { throw APIClientError.invalidResponse }

        if http.statusCode == 304, let cached {
            return try JSONDecoder().decode(T.self, from: cached.data)
        }
        guard (200..<300).contains(http.statusCode) else {
            let message = (try? JSONDecoder().decode(ErrorResponse.self, from: data).error)
                ?? "The service is temporarily unavailable."
            print("\(method) \(path) failed \(http.statusCode): \(message)")
            throw http.statusCode == 404 ? APIClientError.notFound(message) : APIClientError.server(message)
        }
        if let cacheKey, let etag = http.value(forHTTPHeaderField: "ETag") {
            ETagCache.shared.store(.init(etag: etag, data: data), for: cacheKey)
        }
        return try JSONDecoder().decode(T.self, from: data)
    }
}

private struct EmptyResponse: Decodable {}

/// A request body mirrored into value types.
///
/// `[String: Any]` can hold references, so the compiler can't let it cross into a
/// detached task — and silencing that with `nonisolated(unsafe)` asserts a safety it
/// doesn't establish. Mirroring costs one shallow walk of a dictionary we just built,
/// and hands the encoder something that is `Sendable` by construction.
/// Explicitly `nonisolated`: the target defaults to `MainActor`, which would otherwise
/// make the `Encodable` conformance main-actor isolated and drag the encode back onto
/// the thread this exists to keep free.
private nonisolated enum JSONBody: Encodable, Sendable {
    case string(String)
    case bool(Bool)
    case int(Int)
    case double(Double)
    case array([JSONBody])
    case object([String: JSONBody])
    case null

    /// Nil when the value isn't JSON-shaped, which the caller treats as "encode it the
    /// slow way" rather than as a failure.
    init?(_ value: Any) {
        switch value {
        case let value as String: self = .string(value)
        // Bool before Int: a bridged number would otherwise land as an integer.
        case let value as Bool: self = .bool(value)
        case let value as Int: self = .int(value)
        case let value as Double: self = .double(value)
        case is NSNull: self = .null
        case let value as [Any]:
            var items: [JSONBody] = []
            items.reserveCapacity(value.count)
            for element in value {
                guard let mapped = JSONBody(element) else { return nil }
                items.append(mapped)
            }
            self = .array(items)
        case let value as [String: Any]:
            var object: [String: JSONBody] = [:]
            object.reserveCapacity(value.count)
            for (key, element) in value {
                guard let mapped = JSONBody(element) else { return nil }
                object[key] = mapped
            }
            self = .object(object)
        default: return nil
        }
    }

    func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()
        switch self {
        case .string(let value): try container.encode(value)
        case .bool(let value): try container.encode(value)
        case .int(let value): try container.encode(value)
        case .double(let value): try container.encode(value)
        case .array(let value): try container.encode(value)
        case .object(let value): try container.encode(value)
        case .null: try container.encodeNil()
        }
    }
}
