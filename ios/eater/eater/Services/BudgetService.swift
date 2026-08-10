import Foundation

@Observable @MainActor
final class BudgetService {
    /// Cached daily budgets keyed by date string "yyyy-MM-dd"
    var dailyBudgets: [String: Int] = [:]

    private var refreshTask: Task<Void, Never>?

    private static let dateFormatter: DateFormatter = {
        let f = DateFormatter()
        f.dateFormat = "yyyy-MM-dd"
        f.timeZone = .current
        return f
    }()

    // MARK: - Save Today's Budget

    /// Saves the current day's calorie budget through the Worker.
    /// Called whenever HealthKit data refreshes or steps budget is recalculated.
    func saveTodayBudget(_ budget: Int, userId: String) async {
        guard budget > 0 else { return }

        let dateKey = Self.dateFormatter.string(from: Date())
        // Skip write if we already have this value cached
        if dailyBudgets[dateKey] == budget { return }

        do {
            let _: SyncResponse = try await APIClient.sendJSON("/health/sync", body: [
                "dailyBudgets": [[
                    "date": dateKey,
                    "budget": budget,
                    "updatedAt": ISO8601DateFormatter().string(from: Date()),
                ]]
            ], as: SyncResponse.self)

            dailyBudgets[dateKey] = budget
        } catch {
            // Non-critical — don't surface to user
            print("Failed to save daily budget: \(error.localizedDescription)")
        }
    }

    // MARK: - Refresh Budgets

    func listenToBudgets(userId: String) {
        refreshTask?.cancel()
        refreshTask = Task { [weak self] in
            while !Task.isCancelled {
                await self?.refresh()
                try? await Task.sleep(for: .seconds(60))
            }
        }
    }

    func stopListening() {
        refreshTask?.cancel()
        refreshTask = nil
    }

    func refresh() async {
        do {
            let values = try await APIClient.get("/budgets?limit=5000", as: [DailyBudgetResponse].self)
            dailyBudgets = Dictionary(uniqueKeysWithValues: values.map { ($0.date, $0.budget) })
        } catch {
            print("Budget refresh error: \(error.localizedDescription)")
        }
    }

    // MARK: - Lookup

    /// Get the budget for a specific logical day date.
    func budget(for date: Date) -> Int? {
        let dateKey = Self.dateFormatter.string(from: date)
        return dailyBudgets[dateKey]
    }
}

private struct DailyBudgetResponse: Decodable {
    let date: String
    let budget: Int
}

private struct SyncResponse: Decodable {
    let synced: Int
}
