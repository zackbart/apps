import Foundation
import FirebaseFirestore

@Observable @MainActor
final class BudgetService {
    /// Cached daily budgets keyed by date string "yyyy-MM-dd"
    var dailyBudgets: [String: Int] = [:]

    private var db: Firestore { Firestore.firestore() }
    private var listener: ListenerRegistration?

    private static let dateFormatter: DateFormatter = {
        let f = DateFormatter()
        f.dateFormat = "yyyy-MM-dd"
        f.timeZone = .current
        return f
    }()

    // MARK: - Save Today's Budget

    /// Saves the current day's calorie budget to Firestore.
    /// Called whenever HealthKit data refreshes or steps budget is recalculated.
    func saveTodayBudget(_ budget: Int, userId: String) async {
        guard budget > 0 else { return }

        let dateKey = Self.dateFormatter.string(from: Date())
        let docId = "\(userId)_\(dateKey)"

        // Skip write if we already have this value cached
        if dailyBudgets[dateKey] == budget { return }

        do {
            try await db.collection("daily_budgets").document(docId).setData([
                "userId": userId,
                "date": dateKey,
                "budget": budget,
                "updatedAt": ISO8601DateFormatter().string(from: Date()),
            ], merge: true)

            dailyBudgets[dateKey] = budget
        } catch {
            // Non-critical — don't surface to user
            print("Failed to save daily budget: \(error.localizedDescription)")
        }
    }

    // MARK: - Listen to Budgets

    func listenToBudgets(userId: String) {
        listener?.remove()
        listener = db.collection("daily_budgets")
            .whereField("userId", isEqualTo: userId)
            .addSnapshotListener { [weak self] snapshot, error in
                Task { @MainActor in
                    guard let self, let snapshot, error == nil else { return }
                    var budgets: [String: Int] = [:]
                    for doc in snapshot.documents {
                        let data = doc.data()
                        if let date = data["date"] as? String,
                           let budget = data["budget"] as? Int {
                            budgets[date] = budget
                        }
                    }
                    self.dailyBudgets = budgets
                }
            }
    }

    func stopListening() {
        listener?.remove()
        listener = nil
    }

    // MARK: - Lookup

    /// Get the budget for a specific logical day date.
    func budget(for date: Date) -> Int? {
        let dateKey = Self.dateFormatter.string(from: date)
        return dailyBudgets[dateKey]
    }
}
