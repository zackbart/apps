import Foundation
import FirebaseFirestore

struct Burn: Identifiable, Codable {
    @DocumentID var id: String?
    var userId: String
    var source: String // "strava" | "api" | "healthkit"
    var activityName: String
    var calories: Int
    var durationMinutes: Int?
    var createdAt: String
    var externalId: String?

    var date: Date {
        ISO8601DateFormatter().date(from: createdAt) ?? Date()
    }
}
