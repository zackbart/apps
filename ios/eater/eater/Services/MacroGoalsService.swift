import Foundation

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

    var hasGoals: Bool {
        goalMode != .none
    }

    func loadGoals(userId: String) async {
        isLoading = true
        do {
            let data = try await APIClient.get("/settings", as: MacroSettings.self)
            proteinGoalG = data.proteinGoalG
            carbsGoalG = data.carbsGoalG
            fatGoalG = data.fatGoalG
            proteinRatio = data.proteinRatio
            carbsRatio = data.carbsRatio
            fatRatio = data.fatRatio

            let normalizedMode = data.macroGoalMode == "ratio" ? "ratios" : data.macroGoalMode
            if let modeStr = normalizedMode,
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
            updates["proteinGoalG"] = NSNull()
        }

        if let c = carbsG {
            updates["carbsGoalG"] = max(0, min(2000, c))
        } else {
            updates["carbsGoalG"] = NSNull()
        }

        if let f = fatG {
            updates["fatGoalG"] = max(0, min(1000, f))
        } else {
            updates["fatGoalG"] = NSNull()
        }

        if let p = proteinRatioVal {
            updates["proteinRatio"] = max(0, min(100, p))
        } else {
            updates["proteinRatio"] = NSNull()
        }

        if let c = carbsRatioVal {
            updates["carbsRatio"] = max(0, min(100, c))
        } else {
            updates["carbsRatio"] = NSNull()
        }

        if let f = fatRatioVal {
            updates["fatRatio"] = max(0, min(100, f))
        } else {
            updates["fatRatio"] = NSNull()
        }

        do {
            let _: MacroSettings = try await APIClient.sendJSON("/settings", method: "PATCH", body: updates, as: MacroSettings.self)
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

private struct MacroSettings: Decodable {
    let macroGoalMode: String?
    let proteinGoalG: Int?
    let carbsGoalG: Int?
    let fatGoalG: Int?
    let proteinRatio: Int?
    let carbsRatio: Int?
    let fatRatio: Int?
}
