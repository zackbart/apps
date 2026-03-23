import Foundation
import FirebaseFirestore
import AuthenticationServices

@Observable @MainActor
final class StravaService {
    var connection: Connection?
    var isSyncing = false
    var isConnecting = false
    var error: String?
    var syncedCount: Int?

    private let db = Firestore.firestore()
    nonisolated(unsafe) private var listener: ListenerRegistration?

    static let callbackScheme = "eater"

    func listenToConnection(userId: String) {
        listener?.remove()
        listener = db.collection("connections")
            .whereField("userId", isEqualTo: userId)
            .whereField("provider", isEqualTo: "strava")
            .addSnapshotListener { [weak self] snapshot, error in
                guard let self else { return }
                if let error {
                    self.error = error.localizedDescription
                    return
                }
                guard let snapshot else { return }
                self.connection = snapshot.documents.first.flatMap { doc in
                    try? doc.data(as: Connection.self)
                }
            }
    }

    func stopListening() {
        listener?.remove()
        listener = nil
    }

    deinit {
        let listener = self.listener
        listener?.remove()
    }

    var isConnected: Bool { connection != nil }

    var lastSyncedDisplay: String? {
        guard let lastSynced = connection?.lastSyncedAt else { return nil }
        guard let date = ISO8601DateFormatter().date(from: lastSynced) else { return nil }
        let formatter = RelativeDateTimeFormatter()
        formatter.unitsStyle = .abbreviated
        return formatter.localizedString(for: date, relativeTo: Date())
    }

    // MARK: - OAuth via API + ASWebAuthenticationSession

    func connect(idToken: String) async {
        isConnecting = true
        error = nil

        do {
            // 1. Get the OAuth URL from the API
            let redirectURI = "\(Self.callbackScheme)://strava-callback"
            let authUrlResult = try await apiPost("/strava/auth-url", body: ["redirectUri": redirectURI], idToken: idToken)

            guard let urlString = authUrlResult["url"] as? String,
                  let authURL = URL(string: urlString) else {
                throw StravaError.invalidCallback
            }

            // 2. Open the OAuth flow in ASWebAuthenticationSession
            let callbackURL = try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<URL, Error>) in
                let session = ASWebAuthenticationSession(
                    url: authURL,
                    callback: .customScheme(Self.callbackScheme)
                ) { url, error in
                    if let error {
                        continuation.resume(throwing: error)
                    } else if let url {
                        continuation.resume(returning: url)
                    } else {
                        continuation.resume(throwing: StravaError.noCallback)
                    }
                }
                session.prefersEphemeralWebBrowserSession = false
                session.start()
            }

            // 3. Extract code and state from callback URL
            guard let components = URLComponents(url: callbackURL, resolvingAgainstBaseURL: false),
                  let code = components.queryItems?.first(where: { $0.name == "code" })?.value,
                  let state = components.queryItems?.first(where: { $0.name == "state" })?.value else {
                throw StravaError.invalidCallback
            }

            // 4. Send code + state to the API for token exchange
            _ = try await apiPost("/strava/callback", body: ["code": code, "state": state], idToken: idToken)
        } catch {
            if (error as NSError).code != ASWebAuthenticationSessionError.canceledLogin.rawValue {
                self.error = error.localizedDescription
            }
        }

        isConnecting = false
    }

    // MARK: - Sync via API

    func sync(idToken: String) async {
        isSyncing = true
        error = nil
        syncedCount = nil

        do {
            let result = try await apiPost("/strava/sync", body: nil, idToken: idToken)
            syncedCount = result["synced"] as? Int ?? 0
        } catch {
            self.error = error.localizedDescription
        }

        isSyncing = false
    }

    // MARK: - Disconnect via API

    func disconnect(idToken: String) async {
        do {
            _ = try await apiPost("/connections/strava/disconnect", body: nil, idToken: idToken)
        } catch {
            self.error = error.localizedDescription
        }
    }

    // MARK: - Auto-sync check

    func shouldAutoSync() -> Bool {
        guard let lastSynced = connection?.lastSyncedAt,
              let date = ISO8601DateFormatter().date(from: lastSynced) else {
            return connection != nil
        }
        return Date().timeIntervalSince(date) > 3600
    }

    // MARK: - API Helper

    private func apiPost(_ path: String, body: [String: Any]?, idToken: String) async throws -> [String: Any] {
        guard let url = URL(string: "\(Config.apiBaseURL)\(path)") else {
            throw StravaError.invalidCallback
        }

        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("Bearer \(idToken)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.timeoutInterval = 30

        if let body {
            request.httpBody = try JSONSerialization.data(withJSONObject: body)
        }

        let (data, response) = try await URLSession.shared.data(for: request)

        guard let http = response as? HTTPURLResponse else {
            throw StravaError.tokenExchangeFailed
        }

        guard http.statusCode == 200 else {
            let errorBody = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
            let message = errorBody?["error"] as? String ?? "Server error \(http.statusCode)"
            throw StravaError.serverError(message)
        }

        return (try? JSONSerialization.jsonObject(with: data) as? [String: Any]) ?? [:]
    }
}

enum StravaError: LocalizedError {
    case noCallback
    case invalidCallback
    case tokenExchangeFailed
    case tokenRefreshFailed
    case serverError(String)

    var errorDescription: String? {
        switch self {
        case .noCallback: return "No callback received"
        case .invalidCallback: return "Invalid OAuth callback"
        case .tokenExchangeFailed: return "Failed to exchange Strava token"
        case .tokenRefreshFailed: return "Failed to refresh Strava token"
        case .serverError(let msg): return msg
        }
    }
}
