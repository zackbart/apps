import Foundation

struct UserSettings: Codable {
    var dailySteps: Int
    var dailyStepCalories: Int
    var proteinGoalG: Int?
    var carbsGoalG: Int?
    var fatGoalG: Int?

    var latestWeightKg: Double?
    var latestBodyFatPct: Double?
    var latestLeanMassKg: Double?
    var heightCm: Double?
    var bodyMetricsUpdatedAt: String?
}
