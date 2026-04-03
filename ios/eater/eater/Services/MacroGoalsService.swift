import Foundation
import FirebaseFirestore

enum MacroGoalMode: String, CaseIterable {
    case none
    case ratios
    case grams
}

@Observable @MainActor
final class MacroGoalsService {
    var goalMode: MacroGoalMode = .none
    var proteinGoalG: Int?
    var carbsGoalG: Int?
    var fatGoalG: Int?
    var proteinRatio: Int?
    var carbsRatio: Int?
    var fatRatio: Int?
    var isLoading = false
    var error: String?

    private var db: Firestore { Firestore.firestore() }

    var hasGoals: Bool {
        goalMode != .none
    }

    func loadGoals(userId: String) async {
        isLoading = true
        do {
            let doc = try await db.collection("user_settings").document(userId).getDocument()
            if doc.exists, let data = doc.data() {
                proteinGoalG = data["proteinGoalG"] as? Int
                carbsGoalG = data["carbsGoalG"] as? Int
                fatGoalG = data["fatGoalG"] as? Int
                proteinRatio = data["proteinRatio"] as? Int
                carbsRatio = data["carbsRatio"] as? Int
                fatRatio = data["fatRatio"] as? Int

                if let modeStr = data["macroGoalMode"] as? String,
                   let mode = MacroGoalMode(rawValue: modeStr) {
                    goalMode = mode
                } else {
                    // Backward compat: infer mode from existing gram goals
                    if proteinGoalG != nil || carbsGoalG != nil || fatGoalG != nil {
                        goalMode = .grams
                    } else {
                        goalMode = .none
                    }
                }
            }
        } catch {
            print("Load macro goals error: \(error)")
            self.error = "Unable to load your macro goals. Please try again."
        }
        isLoading = false
    }

    func saveGoals(
        mode: MacroGoalMode,
        proteinG: Int?, carbsG: Int?, fatG: Int?,
        proteinRatioVal: Int?, carbsRatioVal: Int?, fatRatioVal: Int?,
        userId: String
    ) async {
        error = nil
        var updates: [String: Any] = [:]

        updates["macroGoalMode"] = mode.rawValue

        if let p = proteinG {
            updates["proteinGoalG"] = max(0, min(1000, p))
        } else {
            updates["proteinGoalG"] = FieldValue.delete()
        }

        if let c = carbsG {
            updates["carbsGoalG"] = max(0, min(2000, c))
        } else {
            updates["carbsGoalG"] = FieldValue.delete()
        }

        if let f = fatG {
            updates["fatGoalG"] = max(0, min(1000, f))
        } else {
            updates["fatGoalG"] = FieldValue.delete()
        }

        if let p = proteinRatioVal {
            updates["proteinRatio"] = max(0, min(100, p))
        } else {
            updates["proteinRatio"] = FieldValue.delete()
        }

        if let c = carbsRatioVal {
            updates["carbsRatio"] = max(0, min(100, c))
        } else {
            updates["carbsRatio"] = FieldValue.delete()
        }

        if let f = fatRatioVal {
            updates["fatRatio"] = max(0, min(100, f))
        } else {
            updates["fatRatio"] = FieldValue.delete()
        }

        do {
            try await db.collection("user_settings").document(userId).setData(updates, merge: true)
            goalMode = mode
            proteinGoalG = proteinG
            carbsGoalG = carbsG
            fatGoalG = fatG
            proteinRatio = proteinRatioVal
            carbsRatio = carbsRatioVal
            fatRatio = fatRatioVal
        } catch {
            print("Save macro goals error: \(error)")
            self.error = "Unable to save your macro goals. Please try again."
        }
    }

    // Legacy overload for backward compat with existing callers
    func saveGoals(proteinG: Int?, carbsG: Int?, fatG: Int?, userId: String) async {
        await saveGoals(
            mode: .grams,
            proteinG: proteinG, carbsG: carbsG, fatG: fatG,
            proteinRatioVal: nil, carbsRatioVal: nil, fatRatioVal: nil,
            userId: userId
        )
    }

    func computedGramGoals(budget: Int) -> (protein: Int, carbs: Int, fat: Int)? {
        guard goalMode == .ratios,
              let p = proteinRatio,
              let c = carbsRatio,
              let f = fatRatio else { return nil }
        // protein: 4 kcal/g, carbs: 4 kcal/g, fat: 9 kcal/g
        return (
            protein: Int(round(Double(budget) * Double(p) / 100.0 / 4.0)),
            carbs: Int(round(Double(budget) * Double(c) / 100.0 / 4.0)),
            fat: Int(round(Double(budget) * Double(f) / 100.0 / 9.0))
        )
    }
}
