import Foundation

/// Everything the calorie widget renders. It excludes the write timestamp so
/// unchanged snapshots do not force timeline reloads.
struct WidgetSnapshot: Equatable {
    var consumed: Int = 0
    var budget: Int?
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

/// Shared on-disk contract used by both the app and widget extension.
struct CalorieWidgetData: Codable {
    var consumed: Int
    var budget: Int?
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

    func normalized(for date: Date = .now, calendar: Calendar = .current) -> CalorieWidgetData {
        guard !calendar.isDate(lastUpdated, inSameDayAs: date) else { return self }
        return CalorieWidgetData(
            snapshot: WidgetSnapshot(
                consumed: 0, budget: nil,
                proteinG: 0, carbsG: 0, fatG: 0,
                goalMode: goalMode,
                proteinGoalG: proteinGoalG, carbsGoalG: carbsGoalG, fatGoalG: fatGoalG,
                proteinRatio: proteinRatio, carbsRatio: carbsRatio, fatRatio: fatRatio
            ),
            lastUpdated: date
        )
    }
}
