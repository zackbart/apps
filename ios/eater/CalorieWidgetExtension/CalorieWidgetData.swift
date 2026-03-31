import Foundation

struct CalorieWidgetData: Codable {
    var consumed: Int
    var budget: Int
    var lastUpdated: Date

    static let suiteName = "group.com.cursorkittens.eater"
    static let key = "widgetData"

    var remaining: Int { budget - consumed }
    var progress: Double { budget > 0 ? min(Double(consumed) / Double(budget), 1.0) : 0 }
    var isOver: Bool { budget > 0 && consumed > budget }
    var isOnTarget: Bool { budget > 0 && abs(remaining) <= 10 }
    var hasBudget: Bool { budget > 0 }

    static func load() -> CalorieWidgetData {
        guard let defaults = UserDefaults(suiteName: suiteName),
              let data = defaults.data(forKey: key),
              let decoded = try? JSONDecoder().decode(CalorieWidgetData.self, from: data)
        else {
            return CalorieWidgetData(consumed: 0, budget: 0, lastUpdated: Date())
        }
        return decoded
    }

    static func save(consumed: Int, budget: Int) {
        let data = CalorieWidgetData(consumed: consumed, budget: budget, lastUpdated: Date())
        guard let encoded = try? JSONEncoder().encode(data) else { return }
        UserDefaults(suiteName: suiteName)?.set(encoded, forKey: key)
    }
}
