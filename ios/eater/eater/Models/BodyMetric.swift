import Foundation
import FirebaseFirestore

enum BodyMetricType: String, Codable {
    case weightKg
    case bodyFatPct
    case leanMassKg
    case heightCm
}

struct BodyMetric: Identifiable, Codable {
    @DocumentID var id: String?
    var userId: String
    var type: String
    var value: Double
    var unit: String
    var measuredAt: String
    var source: String
    var externalId: String?

    var metricType: BodyMetricType? {
        BodyMetricType(rawValue: type)
    }

    var date: Date {
        DayBoundary.parseDate(from: measuredAt)
    }
}
