import Foundation
import BackgroundTasks
import FirebaseAuth
import WidgetKit

enum BackgroundRefreshManager {
    static let taskIdentifier = "com.cursorkittens.eater.widget-refresh"

    static func register() {
        BGTaskScheduler.shared.register(forTaskWithIdentifier: taskIdentifier, using: nil) { task in
            guard let refreshTask = task as? BGAppRefreshTask else { return }
            handleRefresh(refreshTask)
        }
    }

    static func scheduleRefresh() {
        let request = BGAppRefreshTaskRequest(identifier: taskIdentifier)
        request.earliestBeginDate = Date(timeIntervalSinceNow: 15 * 60) // 15 minutes
        try? BGTaskScheduler.shared.submit(request)
    }

    private static func handleRefresh(_ task: BGAppRefreshTask) {
        // Schedule next refresh first
        scheduleRefresh()

        let completion = TaskCompletion(task: task)

        guard Auth.auth().currentUser != nil else {
            completion.finish(success: true)
            return
        }

        let work = Task {
            let refreshed = await refreshWidgetData()
            completion.finish(success: refreshed)
        }

        // Expiration must actually stop the work — otherwise the requests keep running
        // after the system has reclaimed the budget. `TaskCompletion` guarantees
        // `setTaskCompleted` is called exactly once, whichever side gets there first.
        task.expirationHandler = {
            work.cancel()
            completion.finish(success: false)
        }
    }

    /// Returns false when the refresh was cancelled or the requests failed.
    private static func refreshWidgetData() async -> Bool {
        do {
            let api = APIClient()
            async let mealRequest = api.get("/meals/today", as: WidgetMealSummary.self)
            async let budgetRequest = api.get("/budget/today", as: WidgetBudget.self)
            async let settingsRequest = api.get("/settings", as: WidgetSettings.self)
            let (meals, budget, settings) = try await (mealRequest, budgetRequest, settingsRequest)

            guard !Task.isCancelled else { return false }

            WidgetDataManager.update(WidgetSnapshot(
                consumed: Int(meals.calories.rounded()),
                budget: budget.budget.map { Int($0.rounded()) },
                proteinG: Int(meals.proteinG.rounded()),
                carbsG: Int(meals.carbsG.rounded()),
                fatG: Int(meals.fatG.rounded()),
                goalMode: settings.macroGoalMode ?? "none",
                proteinGoalG: settings.proteinGoalG.map { Int($0.rounded()) },
                carbsGoalG: settings.carbsGoalG.map { Int($0.rounded()) },
                fatGoalG: settings.fatGoalG.map { Int($0.rounded()) },
                proteinRatio: settings.proteinRatio.map { Int($0.rounded()) },
                carbsRatio: settings.carbsRatio.map { Int($0.rounded()) },
                fatRatio: settings.fatRatio.map { Int($0.rounded()) }
            ))
            return true
        } catch {
            return false
        }
    }
}

/// Calls `setTaskCompleted` exactly once. The expiration handler and the work task
/// race each other, and completing a `BGTask` twice traps.
private final class TaskCompletion: @unchecked Sendable {
    private let task: BGTask
    private let lock = NSLock()
    private var finished = false

    init(task: BGTask) {
        self.task = task
    }

    func finish(success: Bool) {
        lock.lock()
        let alreadyFinished = finished
        finished = true
        lock.unlock()

        guard !alreadyFinished else { return }
        task.setTaskCompleted(success: success)
    }
}

private nonisolated struct WidgetMealSummary: Decodable {
    let calories: Double
    let proteinG: Double
    let carbsG: Double
    let fatG: Double
}

private nonisolated struct WidgetBudget: Decodable { let budget: Double? }

private nonisolated struct WidgetSettings: Decodable {
    let macroGoalMode: String?
    let proteinGoalG: Double?
    let carbsGoalG: Double?
    let fatGoalG: Double?
    let proteinRatio: Double?
    let carbsRatio: Double?
    let fatRatio: Double?
}
