import Foundation
import BackgroundTasks
import FirebaseAuth
import FirebaseFirestore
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
        let db = Firestore.firestore()
        let (start, end) = DayBoundary.todayQueryRange()

        // Fetch today's meals
        var totalCalories = 0
        var totalProtein = 0
        var totalCarbs = 0
        var totalFat = 0

        do {
            let mealSnapshot = try await db.collection("meals")
                .whereField("userId", isEqualTo: userId)
                .whereField("createdAt", isGreaterThanOrEqualTo: start)
                .whereField("createdAt", isLessThan: end)
                .getDocuments()

            for doc in mealSnapshot.documents {
                let data = doc.data()
                totalCalories += (data["calories"] as? Int) ?? 0
                totalProtein += (data["proteinG"] as? Int) ?? 0
                totalCarbs += (data["carbsG"] as? Int) ?? 0
                totalFat += (data["fatG"] as? Int) ?? 0
            }
        } catch {
            // If Firestore read fails, just complete without updating
            return
        }

        // Fetch today's budget
        let dateFormatter = DateFormatter()
        dateFormatter.dateFormat = "yyyy-MM-dd"
        dateFormatter.timeZone = .current
        let dateKey = dateFormatter.string(from: Date())

        var budget = 0
        do {
            let budgetDoc = try await db.collection("daily_budgets")
                .document("\(userId)_\(dateKey)")
                .getDocument()
            if budgetDoc.exists {
                budget = (budgetDoc.data()?["budget"] as? Int) ?? 0
            }
        } catch {
            // Continue with 0 budget
        }

        // Fetch macro goals
        var goalMode = "none"
        var proteinGoalG: Int?
        var carbsGoalG: Int?
        var fatGoalG: Int?
        var proteinRatio: Int?
        var carbsRatio: Int?
        var fatRatio: Int?

        do {
            let settingsDoc = try await db.collection("user_settings")
                .document(userId)
                .getDocument()
            if let data = settingsDoc.data() {
                goalMode = (data["macroGoalMode"] as? String) ?? "none"
                proteinGoalG = data["proteinGoalG"] as? Int
                carbsGoalG = data["carbsGoalG"] as? Int
                fatGoalG = data["fatGoalG"] as? Int
                proteinRatio = data["proteinRatio"] as? Int
                carbsRatio = data["carbsRatio"] as? Int
                fatRatio = data["fatRatio"] as? Int
            }
        } catch {
            // Continue with defaults
        }

        // Update widget
        WidgetDataManager.update(
            consumed: totalCalories,
            budget: budget,
            proteinG: totalProtein,
            carbsG: totalCarbs,
            fatG: totalFat,
            goalMode: goalMode,
            proteinGoalG: proteinGoalG,
            carbsGoalG: carbsGoalG,
            fatGoalG: fatGoalG,
            proteinRatio: proteinRatio,
            carbsRatio: carbsRatio,
            fatRatio: fatRatio
        )
    }
}
