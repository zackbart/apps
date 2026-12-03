import Foundation

extension CalorieWidgetData {
    static let suiteName = "group.com.cursorkittens.eater"
    static let key = "widgetData"

    static func load() -> CalorieWidgetData {
        guard let defaults = UserDefaults(suiteName: suiteName),
              let data = defaults.data(forKey: key),
              let decoded = try? JSONDecoder().decode(CalorieWidgetData.self, from: data)
        else {
            return CalorieWidgetData(snapshot: WidgetSnapshot(), lastUpdated: .now)
        }
        return decoded.normalized()
    }
}
