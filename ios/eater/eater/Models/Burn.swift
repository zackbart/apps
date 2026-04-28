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

    var distanceMeters: Double? = nil
    var elevationGainMeters: Double? = nil
    var avgHeartRate: Int? = nil
    var maxHeartRate: Int? = nil
    var activeKcal: Int? = nil
    var totalKcal: Int? = nil

    var date: Date {
        DayBoundary.parseDate(from: createdAt)
    }
}
