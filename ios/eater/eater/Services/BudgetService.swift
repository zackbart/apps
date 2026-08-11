import Foundation

@Observable @MainActor
final class BudgetService {
    /// Cached daily budgets keyed by date string "yyyy-MM-dd"
    var dailyBudgets: [String: Int] = [:]

    @ObservationIgnored private let gate = RefreshGate()
    /// `saveTodayBudget` is driven from both scene activation and `TodayView.loadData`,
    /// which fire within milliseconds of each other on launch. Without this, two callers
    /// both miss the `dailyBudgets` cache and POST the same budget twice.
    @ObservationIgnored private let saveFlight = SingleFlight()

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

        await saveFlight.run { [weak self] in
            guard let self else { return }
            // A caller parked behind an in-flight save re-checks here: if that save
            // already stored our value there is nothing to send. If it stored a
            // *different* one, this call yields to it and the next refresh (activation,
            // HealthKit update, pull-to-refresh) writes the newer number.
            guard self.dailyBudgets[dateKey] != budget else { return }
            await self.writeTodayBudget(budget, dateKey: dateKey)
        }
    }

    private func writeTodayBudget(_ budget: Int, dateKey: String) async {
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

    /// Full download of the stored budget snapshots. Skipped while the cache is fresh
    /// unless `force` is set (pull-to-refresh).
    func refresh(force: Bool = false) async {
        await gate.perform(force: force) { [weak self] isCurrent in
            do {
                let values = try await APIClient.get("/budgets?limit=5000", as: [DailyBudgetResponse].self)
                guard let self, isCurrent() else { return false }
                self.dailyBudgets = Dictionary(uniqueKeysWithValues: values.map { ($0.date, $0.budget) })
                return true
            } catch {
                print("Budget refresh error: \(error.localizedDescription)")
                return false
            }
        }
    }

    /// Clear cached state on sign-out / account switch.
    func reset() {
        gate.invalidate()
        saveFlight.cancel()
        dailyBudgets = [:]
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
