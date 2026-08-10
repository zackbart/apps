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

        guard let user = Auth.auth().currentUser else {
            task.setTaskCompleted(success: true)
            return
        }
        let userId = user.uid

        // Set expiration handler
        task.expirationHandler = {
            task.setTaskCompleted(success: false)
        }

        Task {
            await refreshWidgetData(userId: userId)
            task.setTaskCompleted(success: true)
        }
    }

    private static func refreshWidgetData(userId: String) async {
        do {
            async let mealRequest = APIClient.get("/meals/today", as: WidgetMealSummary.self)
            async let budgetRequest = APIClient.get("/budget/today", as: WidgetBudget.self)
            async let settingsRequest = APIClient.get("/settings", as: WidgetSettings.self)
            let (meals, budget, settings) = try await (mealRequest, budgetRequest, settingsRequest)

            WidgetDataManager.update(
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
            )
        } catch {
            return
        }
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
