import Foundation

extension Notification.Name {
    static let eaterDataChanged = Notification.Name("eater.data.changed")
}

@MainActor
final class AppStore {
    static let shared = AppStore()
    let api = APIClient()

    private(set) var meals: [Meal] = []
    private(set) var today = TodaySummary(calories: 0, proteinG: 0, carbsG: 0, fatG: 0, fiberG: 0, mealCount: 0)
    private(set) var budget = BudgetResponse(budget: nil, budgetSource: "none", basal: nil, basalSource: nil, activeEnergy: nil, activitySource: nil)
    private(set) var settings: SettingsResponse?
    private(set) var summaries: [DailySummary] = []

    private init() {}

    func refreshAll() async throws {
        async let meals: [Meal] = api.get("/meals?limit=200")
        async let today: TodaySummary = api.get("/meals/today")
        async let budget: BudgetResponse = api.get("/budget/today")
        async let settings: SettingsResponse = api.get("/settings")
        async let summaries: [DailySummary] = api.get("/daily-summaries?limit=60")
        self.meals = try await meals
        self.today = try await today
        self.budget = try await budget
        self.settings = try await settings
        self.summaries = try await summaries
        notify()
    }

    func refreshToday() async throws {
        async let meals: [Meal] = api.get("/meals?limit=100")
        async let today: TodaySummary = api.get("/meals/today")
        async let budget: BudgetResponse = api.get("/budget/today")
        self.meals = try await meals
        self.today = try await today
        self.budget = try await budget
        notify()
    }

    func refreshHistory() async throws {
        async let meals: [Meal] = api.get("/meals?limit=200")
        async let summaries: [DailySummary] = api.get("/daily-summaries?limit=60")
        self.meals = try await meals
        self.summaries = try await summaries
        notify()
    }

    func refreshSettings() async throws {
        settings = try await api.get("/settings")
        budget = try await api.get("/budget/today")
        notify()
    }

    func clear() {
        meals = []
        today = TodaySummary(calories: 0, proteinG: 0, carbsG: 0, fatG: 0, fiberG: 0, mealCount: 0)
        budget = BudgetResponse(budget: nil, budgetSource: "none", basal: nil, basalSource: nil, activeEnergy: nil, activitySource: nil)
        settings = nil
        summaries = []
        notify()
    }

    func notify() {
        WidgetDataManager.update(WidgetSnapshot(
            consumed: Int(today.calories.rounded()),
            budget: budget.budget.map { Int($0.rounded()) },
            proteinG: Int(today.proteinG.rounded()),
            carbsG: Int(today.carbsG.rounded()),
            fatG: Int(today.fatG.rounded()),
            goalMode: settings?.macroGoalMode ?? "none",
            proteinGoalG: settings?.proteinGoalG.map { Int($0.rounded()) },
            carbsGoalG: settings?.carbsGoalG.map { Int($0.rounded()) },
            fatGoalG: settings?.fatGoalG.map { Int($0.rounded()) },
            proteinRatio: settings?.proteinRatio.map { Int($0.rounded()) },
            carbsRatio: settings?.carbsRatio.map { Int($0.rounded()) },
            fatRatio: settings?.fatRatio.map { Int($0.rounded()) }
        ))
        NotificationCenter.default.post(name: .eaterDataChanged, object: self)
    }
}
