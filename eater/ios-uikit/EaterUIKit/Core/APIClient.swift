import Foundation
import FirebaseAuth

enum APIError: LocalizedError {
    case notSignedIn
    case invalidResponse
    case server(String)

    var errorDescription: String? {
        switch self {
        case .notSignedIn: "Sign in again to continue."
        case .invalidResponse: "Eater received an invalid response."
        case .server(let message): message
        }
    }
}
final class APIClient: @unchecked Sendable {
    private struct ErrorBody: Decodable { let error: String? }
    private let baseURL = URL(string: "https://eater.onemany.workers.dev")!
    private let session: URLSession

    init() {
        let configuration = URLSessionConfiguration.default
        configuration.urlCache = nil
        configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
        session = URLSession(configuration: configuration)
    }

    func get<T: Decodable>(_ path: String, as type: T.Type = T.self, expectedUserId: String? = nil) async throws -> T {
        try await request(path, method: "GET", body: nil, as: type, expectedUserId: expectedUserId)
    }

    func send<T: Decodable, Body: Encodable>(
        _ path: String,
        method: String = "POST",
        body: Body,
        as type: T.Type = T.self,
        timeout: TimeInterval = 60,
        expectedUserId: String? = nil
    ) async throws -> T {
        try await request(path, method: method, body: try JSONEncoder.eater.encode(body), as: type, timeout: timeout, expectedUserId: expectedUserId)
    }

    func sendWithoutBody<T: Decodable>(
        _ path: String,
        method: String = "POST",
        as type: T.Type = T.self,
        expectedUserId: String? = nil
    ) async throws -> T {
        try await request(path, method: method, body: nil, as: type, expectedUserId: expectedUserId)
    }

    private func request<T: Decodable>(
        _ path: String,
        method: String,
        body: Data?,
        as type: T.Type,
        timeout: TimeInterval = 60,
        expectedUserId: String? = nil
    ) async throws -> T {
        guard let user = Auth.auth().currentUser else { throw APIError.notSignedIn }
        guard expectedUserId == nil || user.uid == expectedUserId else { throw APIError.notSignedIn }
        let token = try await user.getIDToken()
        guard let url = URL(string: path, relativeTo: baseURL) else { throw APIError.invalidResponse }
        var request = URLRequest(url: url)
        request.httpMethod = method
        request.httpBody = body
        request.timeoutInterval = timeout
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        request.setValue(TimeZone.current.identifier, forHTTPHeaderField: "X-Timezone")
        if body != nil { request.setValue("application/json", forHTTPHeaderField: "Content-Type") }

        let (data, response) = try await session.data(for: request)
        guard let http = response as? HTTPURLResponse else { throw APIError.invalidResponse }
        guard (200..<300).contains(http.statusCode) else {
            let message = (try? JSONDecoder.eater.decode(ErrorBody.self, from: data).error)
                ?? "Eater is unavailable right now. Try again."
            throw APIError.server(message)
        }
        do {
            return try JSONDecoder.eater.decode(T.self, from: data)
        } catch {
            throw APIError.invalidResponse
        }
    }
}
