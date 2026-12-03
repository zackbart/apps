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

        let operation = BackgroundRefreshOperation(task: task)
        task.expirationHandler = { operation.expire() }

        guard Bundle.main.path(forResource: "GoogleService-Info", ofType: "plist") != nil,
              let userId = Auth.auth().currentUser?.uid else {
            operation.finish(success: true)
            return
        }

        operation.start { await refreshWidgetData(userId: userId) }
    }

    /// Returns false when the refresh was cancelled or the requests failed.
    private static func refreshWidgetData(userId: String) async -> Bool {
        do {
            let api = APIClient()
            async let mealRequest = api.get("/meals/today", as: WidgetMealSummary.self, expectedUserId: userId)
            async let budgetRequest = api.get("/budget/today", as: WidgetBudget.self, expectedUserId: userId)
            async let settingsRequest = api.get("/settings", as: WidgetSettings.self, expectedUserId: userId)
            let (meals, budget, settings) = try await (mealRequest, budgetRequest, settingsRequest)

            guard !Task.isCancelled, Auth.auth().currentUser?.uid == userId else { return false }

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

/// Installs expiration handling before work starts, cancels expired requests, and
/// calls `setTaskCompleted` exactly once.
private final class BackgroundRefreshOperation: @unchecked Sendable {
    private let task: BGTask
    private let lock = NSLock()
    private var finished = false
    private var expired = false
    private var work: Task<Void, Never>?

    init(task: BGTask) {
        self.task = task
    }

    func start(_ body: @escaping @Sendable () async -> Bool) {
        lock.lock()
        guard !expired else {
            lock.unlock()
            finish(success: false)
            return
        }
        let work = Task { [weak self] in
            let success = await body()
            self?.finish(success: success && !Task.isCancelled)
        }
        self.work = work
        lock.unlock()
    }

    func expire() {
        lock.lock()
        expired = true
        let work = work
        lock.unlock()
        work?.cancel()
        finish(success: false)
    }

    func finish(success: Bool) {
        lock.lock()
        let alreadyFinished = finished
        finished = true
        work = nil
        lock.unlock()

        guard !alreadyFinished else { return }
        task.expirationHandler = nil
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
