import Foundation
import FirebaseFirestore

struct Connection: Identifiable, Codable {
    @DocumentID var id: String?
    var userId: String
    var provider: String // "strava"
    var accessToken: String
    var refreshToken: String
    var expiresAt: Int
    var athleteId: String
    var lastSyncedAt: String?
}
