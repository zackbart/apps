import Foundation
import FirebaseFirestore

/// Per-mile split for a run or walk. Index is 1-based (mile number).
/// The final split may be a partial mile; its distance reflects the actual
/// distance covered, not a full mile.
struct WorkoutSplit: Codable {
    var index: Int          // 1-based mile number
    var distanceMeters: Double
    var durationSec: Int
    var paceSecPerMi: Int
}

struct Burn: Identifiable, Codable {
    @DocumentID var id: String?
    var userId: String
    var source: String // "api" | "healthkit"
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

    var splits: [WorkoutSplit]? = nil
    var avgCadenceSpm: Int? = nil
    /// Exact workout duration in seconds (durationMinutes truncates; prefer this
    /// when present for pace/reconciliation math).
    var durationSec: Int? = nil

    var date: Date {
        DayBoundary.parseDate(from: createdAt)
    }
}
