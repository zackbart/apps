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

    static var clientId: String { Config.stravaClientId }
    static var clientSecret: String { Config.stravaClientSecret }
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

    // MARK: - OAuth via ASWebAuthenticationSession

    func connect(userId: String) async {
        isConnecting = true
        error = nil

        let redirectURI = "\(Self.callbackScheme)://strava-callback"
        let scope = "activity:read_all"
        let state = UUID().uuidString

        let urlString = "https://www.strava.com/oauth/authorize"
            + "?client_id=\(Self.clientId)"
            + "&redirect_uri=\(redirectURI)"
            + "&response_type=code"
            + "&scope=\(scope)"
            + "&state=\(state)"

        guard let authURL = URL(string: urlString) else {
            error = "Invalid auth URL"
            isConnecting = false
            return
        }

        do {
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

            guard let components = URLComponents(url: callbackURL, resolvingAgainstBaseURL: false),
                  let code = components.queryItems?.first(where: { $0.name == "code" })?.value,
                  let returnedState = components.queryItems?.first(where: { $0.name == "state" })?.value,
                  returnedState == state else {
                throw StravaError.invalidCallback
            }

            try await exchangeToken(code: code, userId: userId)
        } catch {
            if (error as NSError).code != ASWebAuthenticationSessionError.canceledLogin.rawValue {
                self.error = error.localizedDescription
            }
        }

        isConnecting = false
    }

    private func exchangeToken(code: String, userId: String) async throws {
        let body: [String: Any] = [
            "client_id": Self.clientId,
            "client_secret": Self.clientSecret,
            "code": code,
            "grant_type": "authorization_code",
        ]

        var request = URLRequest(url: URL(string: "https://www.strava.com/oauth/token")!)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONSerialization.data(withJSONObject: body)

        let (data, response) = try await URLSession.shared.data(for: request)
        guard let http = response as? HTTPURLResponse, http.statusCode == 200 else {
            throw StravaError.tokenExchangeFailed
        }

        guard let json = try JSONSerialization.jsonObject(with: data) as? [String: Any],
              let athlete = json["athlete"] as? [String: Any],
              let accessToken = json["access_token"] as? String,
              let refreshToken = json["refresh_token"] as? String,
              let expiresAt = json["expires_at"] as? Int,
              let athleteId = athlete["id"] else {
            throw StravaError.tokenExchangeFailed
        }

        let connectionData: [String: Any] = [
            "userId": userId,
            "provider": "strava",
            "accessToken": accessToken,
            "refreshToken": refreshToken,
            "expiresAt": expiresAt,
            "athleteId": String(describing: athleteId),
            "lastSyncedAt": NSNull(),
        ]

        let existing = try await db.collection("connections")
            .whereField("userId", isEqualTo: userId)
            .whereField("provider", isEqualTo: "strava")
            .getDocuments()

        if let doc = existing.documents.first {
            try await doc.reference.updateData([
                "accessToken": accessToken,
                "refreshToken": refreshToken,
                "expiresAt": expiresAt,
                "athleteId": String(describing: athleteId),
            ])
        } else {
            try await db.collection("connections").addDocument(data: connectionData)
        }
    }

    // MARK: - Sync Activities

    func sync(userId: String) async {
        guard var conn = connection else { return }
        isSyncing = true
        error = nil
        syncedCount = nil

        do {
            if conn.expiresAt < Int(Date().timeIntervalSince1970) {
                conn = try await refreshToken(conn)
            }

            let afterTimestamp = Int(Date().timeIntervalSince1970) - 7 * 86400
            guard let url = URL(string: "https://www.strava.com/api/v3/athlete/activities?per_page=30&after=\(afterTimestamp)") else {
                throw StravaError.tokenExchangeFailed
            }
            var request = URLRequest(url: url)
            request.setValue("Bearer \(conn.accessToken)", forHTTPHeaderField: "Authorization")

            let (data, response) = try await URLSession.shared.data(for: request)
            guard let http = response as? HTTPURLResponse, http.statusCode == 200 else {
                throw StravaError.tokenRefreshFailed
            }

            guard let activities = try JSONSerialization.jsonObject(with: data) as? [[String: Any]] else {
                throw StravaError.tokenExchangeFailed
            }

            var synced = 0
            for activity in activities {
                guard let activityId = activity["id"] else { continue }
                let externalId = String(describing: activityId)

                let existing = try await db.collection("burns")
                    .whereField("externalId", isEqualTo: externalId)
                    .whereField("userId", isEqualTo: userId)
                    .getDocuments()

                if !existing.documents.isEmpty { continue }

                guard let detailURL = URL(string: "https://www.strava.com/api/v3/activities/\(activityId)") else { continue }
                var detailReq = URLRequest(url: detailURL)
                detailReq.setValue("Bearer \(conn.accessToken)", forHTTPHeaderField: "Authorization")
                let (detailData, detailResponse) = try await URLSession.shared.data(for: detailReq)

                guard let detailHttp = detailResponse as? HTTPURLResponse, detailHttp.statusCode == 200,
                      let detail = try JSONSerialization.jsonObject(with: detailData) as? [String: Any] else {
                    continue
                }

                let burnData: [String: Any] = [
                    "userId": userId,
                    "source": "strava",
                    "activityName": activity["name"] as? String ?? "Activity",
                    "calories": detail["calories"] as? Int ?? 0,
                    "durationMinutes": ((activity["moving_time"] as? Int) ?? 0) / 60,
                    "createdAt": activity["start_date"] as? String ?? ISO8601DateFormatter().string(from: Date()),
                    "externalId": externalId,
                ]

                try await db.collection("burns").addDocument(data: burnData)
                synced += 1
            }

            if let connId = conn.id {
                try await db.collection("connections").document(connId).updateData([
                    "lastSyncedAt": ISO8601DateFormatter().string(from: Date())
                ])
            }

            syncedCount = synced
        } catch {
            self.error = error.localizedDescription
        }

        isSyncing = false
    }

    private func refreshToken(_ conn: Connection) async throws -> Connection {
        let body: [String: Any] = [
            "client_id": Self.clientId,
            "client_secret": Self.clientSecret,
            "grant_type": "refresh_token",
            "refresh_token": conn.refreshToken,
        ]

        var request = URLRequest(url: URL(string: "https://www.strava.com/oauth/token")!)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONSerialization.data(withJSONObject: body)

        let (data, response) = try await URLSession.shared.data(for: request)
        guard let http = response as? HTTPURLResponse, http.statusCode == 200 else {
            throw StravaError.tokenRefreshFailed
        }

        guard let json = try JSONSerialization.jsonObject(with: data) as? [String: Any],
              let accessToken = json["access_token"] as? String,
              let refreshToken = json["refresh_token"] as? String,
              let expiresAt = json["expires_at"] as? Int else {
            throw StravaError.tokenRefreshFailed
        }

        if let connId = conn.id {
            try await db.collection("connections").document(connId).updateData([
                "accessToken": accessToken,
                "refreshToken": refreshToken,
                "expiresAt": expiresAt,
            ])
        }

        var updated = conn
        updated.accessToken = accessToken
        updated.refreshToken = refreshToken
        updated.expiresAt = expiresAt
        return updated
    }

    // MARK: - Disconnect

    func disconnect() async {
        guard let connId = connection?.id else { return }
        do {
            try await db.collection("connections").document(connId).delete()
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
}

enum StravaError: LocalizedError {
    case noCallback
    case invalidCallback
    case tokenExchangeFailed
    case tokenRefreshFailed

    var errorDescription: String? {
        switch self {
        case .noCallback: return "No callback received"
        case .invalidCallback: return "Invalid OAuth callback"
        case .tokenExchangeFailed: return "Failed to exchange Strava token"
        case .tokenRefreshFailed: return "Failed to refresh Strava token"
        }
    }
}
