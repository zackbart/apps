import Foundation

@Observable @MainActor
final class StepsService {
    var dailySteps: Int = 0
    var dailyStepCalories: Int = 0
    var isLoading = false
    var error: String?

    @ObservationIgnored private let gate = RefreshGate()

    /// Reads the stored step goal. Skipped while the cached value is fresh unless
    /// `force` is set (pull-to-refresh).
    func loadSteps(userId: String, force: Bool = false) async {
        await gate.perform(force: force) { [weak self] isCurrent in
            self?.isLoading = true
            defer { self?.isLoading = false }
            do {
                let value = try await APIClient.get("/settings/steps", as: StepSettings?.self)
                guard let self, isCurrent() else { return false }
                self.dailySteps = value?.steps ?? 0
                self.dailyStepCalories = value?.calories ?? 0
                return true
            } catch {
                guard let self, isCurrent() else { return false }
                print("Load steps error: \(error)")
                self.error = "Unable to load your step goal. Please try again."
                return false
            }
        }
    }

    /// Clear cached state on sign-out / account switch.
    func reset() {
        gate.invalidate()
        dailySteps = 0
        dailyStepCalories = 0
        error = nil
        isLoading = false
    }

    func saveSteps(_ steps: Int, userId: String) async {
        error = nil
        guard steps >= 0 && steps <= 200_000 else {
            error = "Steps must be between 0 and 200,000"
            return
        }

        do {
            let value: StepSettings = try await APIClient.sendJSON("/settings/steps", body: ["steps": steps], as: StepSettings.self)
            dailySteps = value.steps
            dailyStepCalories = value.calories
        } catch {
            print("Save steps error: \(error)")
            self.error = "Unable to save your step goal. Please try again."
        }
    }

    /// Total daily calorie budget without double-counting steps and burns.
    ///
    /// `dailyStepCalories` is already `baseBMR + steps × 0.035` (basal + step
    /// energy in one number), so adding measured `activityCalories` on top counted
    /// the same movement twice. Instead take a SINGLE activity signal — the larger
    /// of step-derived energy vs measured burns — on top of the flat basal. This
    /// mirrors the server's `computeBudget` (basal + max(steps, burns)) for the
    /// no-HealthKit-BMR fallback case this method serves:
    ///   max(dailyStepCalories, baseBMR + activityCalories)
    ///     = baseBMR + max(steps × 0.035, activityCalories)
    func totalBudget(activityCalories: Int) -> Int {
        max(dailyStepCalories, CalorieCalculator.baseBMR + activityCalories)
    }
}

private struct StepSettings: Decodable {
    let steps: Int
    let calories: Int
}
