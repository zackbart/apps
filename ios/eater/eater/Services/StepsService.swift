import Foundation
import FirebaseFirestore

@Observable @MainActor
final class StepsService {
    var dailySteps: Int = 0
    var dailyStepCalories: Int = 0
    var isLoading = false
    var error: String?

    private var db: Firestore { Firestore.firestore() }

    func loadSteps(userId: String) async {
        isLoading = true
        do {
            let doc = try await db.collection("user_settings").document(userId).getDocument()
            if doc.exists, let data = doc.data() {
                dailySteps = data["dailySteps"] as? Int ?? 0
                dailyStepCalories = data["dailyStepCalories"] as? Int ?? 0
            }
        } catch {
            print("Load steps error: \(error)")
            self.error = "Unable to load your step goal. Please try again."
        }
        isLoading = false
    }

    func saveSteps(_ steps: Int, userId: String) async {
        error = nil
        guard steps >= 0 && steps <= 200_000 else {
            error = "Steps must be between 0 and 200,000"
            return
        }

        let calories = CalorieCalculator.stepsToCalories(steps)

        do {
            try await db.collection("user_settings").document(userId).setData([
                "dailySteps": steps,
                "dailyStepCalories": calories,
            ], merge: true)

            dailySteps = steps
            dailyStepCalories = calories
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
