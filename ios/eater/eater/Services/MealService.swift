import Foundation
import FirebaseFirestore

@Observable @MainActor
final class MealService {
    var todayMeals: [Meal] = []
    var allMeals: [Meal] = []
    var isAnalyzing = false
    var latestResult: Meal?
    var error: String?
    var deleteError: String?

    private var db: Firestore { Firestore.firestore() }
    private var listener: ListenerRegistration?

    private static let maxImageBytes = 4 * 1024 * 1024 // 4 MB

    static var apiBaseURL: String { Config.apiBaseURL }

    func listenToMeals(userId: String) {
        listener?.remove()
        listener = db.collection("meals")
            .whereField("userId", isEqualTo: userId)
            .order(by: "createdAt", descending: true)
            .addSnapshotListener { [weak self] snapshot, error in
                guard let self else { return }
                if let error {
                    self.error = error.localizedDescription
                    return
                }
                guard let snapshot else { return }
                let meals = snapshot.documents.compactMap { doc in
                    try? doc.data(as: Meal.self)
                }
                self.allMeals = meals
                self.updateTodayMeals()
            }
    }

    func stopListening() {
        listener?.remove()
        listener = nil
    }

    private func updateTodayMeals() {
        let (start, end) = DayBoundary.todayQueryRange()
        todayMeals = allMeals.filter { meal in
            meal.createdAt >= start && meal.createdAt <= end
        }
    }

    var todayCalories: Int { todayMeals.reduce(0) { $0 + $1.calories } }
    var todayProtein: Int { todayMeals.reduce(0) { $0 + $1.proteinG } }
    var todayCarbs: Int { todayMeals.reduce(0) { $0 + $1.carbsG } }
    var todayFat: Int { todayMeals.reduce(0) { $0 + $1.fatG } }

    // MARK: - Delete Meal

    func deleteMeal(mealId: String) async {
        deleteError = nil
        do {
            try await db.collection("meals").document(mealId).delete()
        } catch {
            deleteError = error.localizedDescription
        }
    }

    // MARK: - Analyze Meal via Backend API

    func analyzeMeal(imageData: Data?, mimeType: String?, description: String, idToken: String) async {
        isAnalyzing = true
        error = nil
        latestResult = nil

        do {
            var body: [String: Any] = ["description": description]
            if let imageData {
                guard imageData.count <= Self.maxImageBytes else {
                    throw MealError.serverError("Image is too large. Please choose a smaller photo.")
                }
                body["imageBase64"] = imageData.base64EncodedString()
                body["mimeType"] = mimeType ?? "image/jpeg"
            }

            guard let url = URL(string: "\(Self.apiBaseURL)/api/analyze-meal") else {
                throw MealError.invalidResponse
            }

            var request = URLRequest(url: url)
            request.httpMethod = "POST"
            request.setValue("Bearer \(idToken)", forHTTPHeaderField: "Authorization")
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.timeoutInterval = 30
            request.httpBody = try JSONSerialization.data(withJSONObject: body)

            let (data, response) = try await URLSession.shared.data(for: request)

            guard let httpResponse = response as? HTTPURLResponse else {
                throw MealError.invalidResponse
            }

            guard httpResponse.statusCode == 200 else {
                let errorBody = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
                let message = errorBody?["error"] as? String ?? "Server error \(httpResponse.statusCode)"
                throw MealError.serverError(message)
            }

            guard let json = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
                throw MealError.invalidResponse
            }

            latestResult = Meal(
                id: json["id"] as? String,
                userId: "",
                createdAt: json["createdAt"] as? String ?? ISO8601DateFormatter().string(from: Date()),
                name: json["name"] as? String ?? "Unknown",
                description: description.isEmpty ? nil : description,
                calories: json["calories"] as? Int ?? 0,
                proteinG: json["protein_g"] as? Int ?? 0,
                carbsG: json["carbs_g"] as? Int ?? 0,
                fatG: json["fat_g"] as? Int ?? 0,
                confidence: json["confidence"] as? String ?? "low",
                portionNotes: json["portion_notes"] as? String
            )
        } catch {
            self.error = error.localizedDescription
        }

        isAnalyzing = false
    }
}

enum MealError: LocalizedError {
    case invalidResponse
    case serverError(String)

    var errorDescription: String? {
        switch self {
        case .invalidResponse: return "Invalid server response"
        case .serverError(let msg): return msg
        }
    }
}
