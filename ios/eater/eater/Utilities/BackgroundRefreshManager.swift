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

        guard let user = Auth.auth().currentUser else {
            completion.finish(success: true)
            return
        }
        let userId = user.uid

        let work = Task {
            let refreshed = await refreshWidgetData(userId: userId)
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
    private static func refreshWidgetData(userId: String) async -> Bool {
        do {
            async let mealRequest = APIClient.get("/meals/today", as: WidgetMealSummary.self)
            async let budgetRequest = APIClient.get("/budget/today", as: WidgetBudget.self)
            async let settingsRequest = APIClient.get("/settings", as: WidgetSettings.self)
            let (meals, budget, settings) = try await (mealRequest, budgetRequest, settingsRequest)

            guard !Task.isCancelled else { return false }

            WidgetDataManager.update(WidgetSnapshot(
                consumed: meals.calories,
                budget: budget.budget,
                proteinG: meals.proteinG,
                carbsG: meals.carbsG,
                fatG: meals.fatG,
                goalMode: settings.macroGoalMode ?? "none",
                proteinGoalG: settings.proteinGoalG,
                carbsGoalG: settings.carbsGoalG,
                fatGoalG: settings.fatGoalG,
                proteinRatio: settings.proteinRatio,
                carbsRatio: settings.carbsRatio,
                fatRatio: settings.fatRatio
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
    let calories: Int
    let proteinG: Int
    let carbsG: Int
    let fatG: Int
}

private nonisolated struct WidgetBudget: Decodable { let budget: Int }

private nonisolated struct WidgetSettings: Decodable {
    let macroGoalMode: String?
    let proteinGoalG: Int?
    let carbsGoalG: Int?
    let fatGoalG: Int?
    let proteinRatio: Int?
    let carbsRatio: Int?
    let fatRatio: Int?
}
