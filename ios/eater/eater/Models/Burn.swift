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

    var distanceMeters: Double?
    var elevationGainMeters: Double?
    var avgHeartRate: Int?
    var maxHeartRate: Int?
    var activeKcal: Int?
    var totalKcal: Int?

    var date: Date {
        DayBoundary.parseDate(from: createdAt)
    }
}
