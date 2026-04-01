import Foundation
import FirebaseFirestore

@Observable @MainActor
final class MacroGoalsService {
    var proteinGoalG: Int?
    var carbsGoalG: Int?
    var fatGoalG: Int?
    var isLoading = false
    var error: String?

    private var db: Firestore { Firestore.firestore() }

    var hasGoals: Bool {
        proteinGoalG != nil || carbsGoalG != nil || fatGoalG != nil
    }

    func loadGoals(userId: String) async {
        isLoading = true
        do {
            let doc = try await db.collection("user_settings").document(userId).getDocument()
            if doc.exists, let data = doc.data() {
                proteinGoalG = data["proteinGoalG"] as? Int
                carbsGoalG = data["carbsGoalG"] as? Int
                fatGoalG = data["fatGoalG"] as? Int
            }
        } catch {
            self.error = error.localizedDescription
        }
        isLoading = false
    }

    func saveGoals(proteinG: Int?, carbsG: Int?, fatG: Int?, userId: String) async {
        error = nil
        var updates: [String: Any] = [:]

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

        do {
            try await db.collection("user_settings").document(userId).setData(updates, merge: true)
            proteinGoalG = proteinG
            carbsGoalG = carbsG
            fatGoalG = fatG
        } catch {
            self.error = error.localizedDescription
        }
    }
}
