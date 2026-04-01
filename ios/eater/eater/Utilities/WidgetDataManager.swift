import Foundation
import WidgetKit

enum WidgetDataManager {
    private static let suiteName = "group.com.cursorkittens.eater"
    private static let key = "widgetData"

    /// Writes current calorie + macro data to the shared App Group container and reloads widget timelines.
    static func update(
        consumed: Int,
        budget: Int,
        proteinG: Int = 0,
        carbsG: Int = 0,
        fatG: Int = 0,
        goalMode: String = "none",
        proteinGoalG: Int? = nil,
        carbsGoalG: Int? = nil,
        fatGoalG: Int? = nil,
        proteinRatio: Int? = nil,
        carbsRatio: Int? = nil,
        fatRatio: Int? = nil
    ) {
        let payload = WidgetPayload(
            consumed: consumed, budget: budget,
            proteinG: proteinG, carbsG: carbsG, fatG: fatG,
            goalMode: goalMode,
            proteinGoalG: proteinGoalG, carbsGoalG: carbsGoalG, fatGoalG: fatGoalG,
            proteinRatio: proteinRatio, carbsRatio: carbsRatio, fatRatio: fatRatio,
            lastUpdated: Date()
        )
        guard let encoded = try? JSONEncoder().encode(payload) else { return }
        UserDefaults(suiteName: suiteName)?.set(encoded, forKey: key)
        WidgetCenter.shared.reloadAllTimelines()
    }
}

private struct WidgetPayload: Codable {
    var consumed: Int
    var budget: Int
    var proteinG: Int
    var carbsG: Int
    var fatG: Int
    var goalMode: String
    var proteinGoalG: Int?
    var carbsGoalG: Int?
    var fatGoalG: Int?
    var proteinRatio: Int?
    var carbsRatio: Int?
    var fatRatio: Int?
    var lastUpdated: Date
}
