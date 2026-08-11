import Foundation
import FirebaseAuth

enum APIClientError: LocalizedError {
    case notSignedIn
    case invalidURL
    case invalidResponse
    case server(String)

    var errorDescription: String? {
        switch self {
        case .notSignedIn: return "Please sign in again."
        case .invalidURL, .invalidResponse: return "The service returned an invalid response."
        case .server(let message): return message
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
        let data = try JSONSerialization.data(withJSONObject: body)
        return try await request(path, method: method, body: data, as: type, timeout: timeout)
    }

    static func delete(_ path: String) async throws {
        let _: EmptyResponse = try await request(path, method: "DELETE", body: nil, as: EmptyResponse.self)
    }

    private static func request<T: Decodable>(
        _ path: String,
        method: String,
        body: Data?,
        as type: T.Type,
        timeout: TimeInterval = 30
    ) async throws -> T {
        guard let user = Auth.auth().currentUser else { throw APIClientError.notSignedIn }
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
            throw APIClientError.server(message)
        }
        if let cacheKey, let etag = http.value(forHTTPHeaderField: "ETag") {
            ETagCache.shared.store(.init(etag: etag, data: data), for: cacheKey)
        }
        return try JSONDecoder().decode(T.self, from: data)
    }
}

private struct EmptyResponse: Decodable {}
