import Foundation

struct CalorieWidgetData: Codable {
    var consumed: Int
    var budget: Int?
    var proteinG: Int
    var carbsG: Int
    var fatG: Int
    var goalMode: String // "none", "ratios", "grams"
    var proteinGoalG: Int?
    var carbsGoalG: Int?
    var fatGoalG: Int?
    var proteinRatio: Int?
    var carbsRatio: Int?
    var fatRatio: Int?
    var lastUpdated: Date

    static let suiteName = "group.com.cursorkittens.eater"
    static let key = "widgetData"

    static func load() -> CalorieWidgetData {
        guard let defaults = UserDefaults(suiteName: suiteName),
              let data = defaults.data(forKey: key),
              let decoded = try? JSONDecoder().decode(CalorieWidgetData.self, from: data)
        else {
            return CalorieWidgetData(
                consumed: 0, budget: nil,
                proteinG: 0, carbsG: 0, fatG: 0,
                goalMode: "none",
                lastUpdated: Date()
            )
        }
        return decoded
    }
}
