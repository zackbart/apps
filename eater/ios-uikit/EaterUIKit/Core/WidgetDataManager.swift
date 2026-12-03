import Foundation
import WidgetKit

enum WidgetDataManager {
    private static let suiteName = "group.com.cursorkittens.eater"
    private static let key = "widgetData"

    /// Writes the snapshot to the shared App Group container and reloads widget
    /// timelines — but only when it differs from what's already stored.
    ///
    /// The stored `lastUpdated` is ignored in that comparison: it changes on every
    /// write, so including it would make every call look like a change and reload
    /// the timelines for nothing.
    static func update(_ snapshot: WidgetSnapshot) {
        guard let defaults = UserDefaults(suiteName: suiteName) else { return }

        if let data = defaults.data(forKey: key),
           let stored = try? JSONDecoder().decode(CalorieWidgetData.self, from: data),
           stored.snapshot == snapshot {
            return
        }

        let payload = CalorieWidgetData(snapshot: snapshot, lastUpdated: Date())
        guard let encoded = try? JSONEncoder().encode(payload) else { return }
        defaults.set(encoded, forKey: key)
        WidgetCenter.shared.reloadAllTimelines()
    }
}
