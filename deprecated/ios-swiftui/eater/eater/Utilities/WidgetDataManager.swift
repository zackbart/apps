import Foundation
import WidgetKit

/// Everything the calorie widget renders. Deliberately excludes the write timestamp,
/// so two snapshots compare equal when the widget would draw the same thing.
struct WidgetSnapshot: Equatable {
    var consumed: Int = 0
    var budget: Int = 0
    var proteinG: Int = 0
    var carbsG: Int = 0
    var fatG: Int = 0
    var goalMode: String = "none"
    var proteinGoalG: Int?
    var carbsGoalG: Int?
    var fatGoalG: Int?
    var proteinRatio: Int?
    var carbsRatio: Int?
    var fatRatio: Int?
}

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
           let stored = try? JSONDecoder().decode(WidgetPayload.self, from: data),
           stored.snapshot == snapshot {
            return
        }

        let payload = WidgetPayload(snapshot: snapshot, lastUpdated: Date())
        guard let encoded = try? JSONEncoder().encode(payload) else { return }
        defaults.set(encoded, forKey: key)
        WidgetCenter.shared.reloadAllTimelines()
    }
}

/// On-disk shape read by the widget extension (`CalorieWidgetData`). Flat, and the
/// key names must stay in step with it.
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

    init(snapshot: WidgetSnapshot, lastUpdated: Date) {
        consumed = snapshot.consumed
        budget = snapshot.budget
        proteinG = snapshot.proteinG
        carbsG = snapshot.carbsG
        fatG = snapshot.fatG
        goalMode = snapshot.goalMode
        proteinGoalG = snapshot.proteinGoalG
        carbsGoalG = snapshot.carbsGoalG
        fatGoalG = snapshot.fatGoalG
        proteinRatio = snapshot.proteinRatio
        carbsRatio = snapshot.carbsRatio
        fatRatio = snapshot.fatRatio
        self.lastUpdated = lastUpdated
    }

    var snapshot: WidgetSnapshot {
        WidgetSnapshot(
            consumed: consumed, budget: budget,
            proteinG: proteinG, carbsG: carbsG, fatG: fatG,
            goalMode: goalMode,
            proteinGoalG: proteinGoalG, carbsGoalG: carbsGoalG, fatGoalG: fatGoalG,
            proteinRatio: proteinRatio, carbsRatio: carbsRatio, fatRatio: fatRatio
        )
    }
}
