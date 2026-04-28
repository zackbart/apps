import Foundation
import FirebaseFirestore

struct DailyHealth: Identifiable, Codable {
    @DocumentID var id: String?
    var userId: String
    var date: String

    var basalKcal: Int?
    var activeKcal: Int?
    var steps: Int?
    var exerciseMinutes: Int?
    var standHours: Int?
    var distanceMeters: Double?
    var flightsClimbed: Int?

    var sleepMinutes: Int?
    var deepSleepMinutes: Int?
    var remSleepMinutes: Int?
    var awakeMinutes: Int?

    var restingHeartRate: Int?
    var heartRateVariabilityMs: Double?
    var vo2Max: Double?

    var updatedAt: String

    var totalEnergyKcal: Int {
        (basalKcal ?? 0) + (activeKcal ?? 0)
    }
}
