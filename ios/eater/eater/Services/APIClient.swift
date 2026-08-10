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

        let (data, response) = try await URLSession.shared.data(for: request)
        guard let http = response as? HTTPURLResponse else { throw APIClientError.invalidResponse }
        guard (200..<300).contains(http.statusCode) else {
            let message = (try? JSONDecoder().decode(ErrorResponse.self, from: data).error)
                ?? "The service is temporarily unavailable."
            throw APIClientError.server(message)
        }
        return try JSONDecoder().decode(T.self, from: data)
    }
}

private struct EmptyResponse: Decodable {}
