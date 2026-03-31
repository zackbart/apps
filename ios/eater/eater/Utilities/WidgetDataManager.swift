import Foundation
import WidgetKit

enum WidgetDataManager {
    private static let suiteName = "group.com.cursorkittens.eater"
    private static let key = "widgetData"

    /// Writes current calorie data to the shared App Group container and reloads widget timelines.
    static func update(consumed: Int, budget: Int) {
        let payload = WidgetPayload(consumed: consumed, budget: budget, lastUpdated: Date())
        guard let encoded = try? JSONEncoder().encode(payload) else { return }
        UserDefaults(suiteName: suiteName)?.set(encoded, forKey: key)
        WidgetCenter.shared.reloadAllTimelines()
    }
}

// Matches CalorieWidgetData in the widget extension
private struct WidgetPayload: Codable {
    var consumed: Int
    var budget: Int
    var lastUpdated: Date
}
