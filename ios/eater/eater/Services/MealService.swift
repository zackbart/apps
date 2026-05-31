import Foundation
import FirebaseFirestore

@Observable @MainActor
final class MealService {
    var todayMeals: [Meal] = []
    var allMeals: [Meal] = []
    var isAnalyzing = false
    var isConfirming = false
    var latestAnalysis: AnalysisResult?
    var latestResult: Meal?
    var error: String?
    var deleteError: String?
    var relogError: String?

    private var db: Firestore { Firestore.firestore() }
    private var listener: ListenerRegistration?

    private static let maxImageBytes = 4 * 1024 * 1024 // 4 MB

    static var apiBaseURL: String { Config.apiBaseURL }
    private static var deviceTimezone: String { TimeZone.current.identifier }

    func listenToMeals(userId: String) {
        listener?.remove()
        listener = db.collection("meals")
            .whereField("userId", isEqualTo: userId)
            .order(by: "createdAt", descending: true)
            .addSnapshotListener { [weak self] snapshot, error in
                Task { @MainActor in
                    guard let self else { return }
                    if let error {
                        print("Meals listener error: \(error)")
                        self.error = "Unable to load your meals. Please try again."
                        return
                    }
                    guard let snapshot else { return }
                    let meals = snapshot.documents.compactMap { doc -> Meal? in
                        do {
                            return try doc.data(as: Meal.self)
                        } catch {
                            print("⚠️ Failed to decode meal \(doc.documentID): \(error)")
                            print("   Raw data: \(doc.data())")
                            return nil
                        }
                    }
                    self.allMeals = meals
                    self.updateTodayMeals()
                }
            }
    }

    func stopListening() {
        listener?.remove()
        listener = nil
    }

    private func updateTodayMeals() {
        let (start, end) = DayBoundary.todayQueryRange()
        todayMeals = allMeals.filter { meal in
            meal.createdAt >= start && meal.createdAt < end
        }
    }

    /// Past meals sorted by frequency (most logged first).
    /// Returns the most recent instance of each, excluding names already logged today.
    var frequentMeals: [Meal] {
        let todayNames = Set(todayMeals.map { Self.normalizeKey($0.name) })

        // Count occurrences by normalized name
        var counts: [String: Int] = [:]
        var mostRecent: [String: Meal] = [:]
        for meal in allMeals {
            let key = Self.normalizeKey(meal.name)
            counts[key, default: 0] += 1
            if mostRecent[key] == nil {
                mostRecent[key] = meal
            }
        }

        // Show meals logged 2+ times, exclude today's, sort by frequency (most logged first)
        let results = counts
            .filter { $0.value >= 2 && !todayNames.contains($0.key) }
            .sorted { $0.value > $1.value }
            .prefix(10)
            .compactMap { mostRecent[$0.key] }


        return results
    }

    /// Normalize meal names for dedup: lowercase, trim whitespace, collapse spaces.
    private static func normalizeKey(_ name: String) -> String {
        name.lowercased()
            .trimmingCharacters(in: .whitespaces)
            .replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression)
    }

    var todayCalories: Int { todayMeals.reduce(0) { $0 + $1.calories } }
    var todayProtein: Int { todayMeals.reduce(0) { $0 + $1.proteinG } }
    var todayCarbs: Int { todayMeals.reduce(0) { $0 + $1.carbsG } }
    var todayFat: Int { todayMeals.reduce(0) { $0 + $1.fatG } }

    // MARK: - Delete Meal (via API for daily_summaries consistency)

    func deleteMeal(mealId: String, idToken: String) async {
        deleteError = nil
        do {
            guard let url = URL(string: "\(Self.apiBaseURL)/meals/\(mealId)") else {
                throw MealError.invalidResponse
            }

            var request = URLRequest(url: url)
            request.httpMethod = "DELETE"
            request.setValue("Bearer \(idToken)", forHTTPHeaderField: "Authorization")
            request.setValue(Self.deviceTimezone, forHTTPHeaderField: "X-Timezone")
            request.timeoutInterval = 15

            let (data, response) = try await URLSession.shared.data(for: request)

            guard let httpResponse = response as? HTTPURLResponse else {
                throw MealError.invalidResponse
            }

            guard httpResponse.statusCode == 200 else {
                let errorBody = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
                print("Delete meal error \(httpResponse.statusCode): \(errorBody?["error"] as? String ?? "unknown")")
                throw MealError.serverError("Unable to delete this meal. Please try again.")
            }
        } catch {
            print("Delete meal error: \(error)")
            deleteError = (error as? MealError)?.errorDescription ?? "Unable to delete this meal. Please try again."
        }
    }

    // MARK: - Relog Meal

    func relogMeal(mealId: String, idToken: String) async -> Bool {
        relogError = nil
        do {
            guard let url = URL(string: "\(Self.apiBaseURL)/meals/relog/\(mealId)") else {
                throw MealError.invalidResponse
            }

            var request = URLRequest(url: url)
            request.httpMethod = "POST"
            request.setValue("Bearer \(idToken)", forHTTPHeaderField: "Authorization")
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.setValue(Self.deviceTimezone, forHTTPHeaderField: "X-Timezone")
            request.timeoutInterval = 15

            let (data, response) = try await URLSession.shared.data(for: request)

            guard let httpResponse = response as? HTTPURLResponse else {
                throw MealError.invalidResponse
            }

            guard httpResponse.statusCode == 200 else {
                let errorBody = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
                print("Relog meal error \(httpResponse.statusCode): \(errorBody?["error"] as? String ?? "unknown")")
                throw MealError.serverError("Unable to re-log this meal. Please try again.")
            }

            return true
        } catch {
            print("Relog meal error: \(error)")
            relogError = (error as? MealError)?.errorDescription ?? "Unable to re-log this meal. Please try again."
            return false
        }
    }

    // MARK: - Edit Meal

    func editMeal(mealId: String, prompt: String, idToken: String) async throws {
        guard let url = URL(string: "\(Self.apiBaseURL)/meals/\(mealId)/edit") else {
            throw MealError.invalidResponse
        }

        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("Bearer \(idToken)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue(Self.deviceTimezone, forHTTPHeaderField: "X-Timezone")
        request.timeoutInterval = 30

        let body: [String: Any] = ["prompt": prompt]
        request.httpBody = try JSONSerialization.data(withJSONObject: body)

        let (data, response) = try await URLSession.shared.data(for: request)

        guard let httpResponse = response as? HTTPURLResponse else {
            throw MealError.invalidResponse
        }

        guard httpResponse.statusCode == 200 else {
            let errorBody = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
            print("Edit meal error \(httpResponse.statusCode): \(errorBody?["error"] as? String ?? "unknown")")
            throw MealError.serverError("Unable to update this meal. Please try again.")
        }
    }

    // MARK: - Phase 1: Analyze Meal (does not save unless high confidence)

    func analyzeMeal(imageData: Data?, mimeType: String?, description: String, idToken: String) async {
        isAnalyzing = true
        error = nil
        latestAnalysis = nil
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

            guard let url = URL(string: "\(Self.apiBaseURL)/meals/analyze") else {
                throw MealError.invalidResponse
            }

            var request = URLRequest(url: url)
            request.httpMethod = "POST"
            request.setValue("Bearer \(idToken)", forHTTPHeaderField: "Authorization")
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.setValue(Self.deviceTimezone, forHTTPHeaderField: "X-Timezone")
            request.timeoutInterval = 30
            request.httpBody = try JSONSerialization.data(withJSONObject: body)

            let (data, response) = try await URLSession.shared.data(for: request)

            guard let httpResponse = response as? HTTPURLResponse else {
                throw MealError.invalidResponse
            }

            guard httpResponse.statusCode == 200 else {
                let errorBody = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
                print("Analyze meal error \(httpResponse.statusCode): \(errorBody?["error"] as? String ?? "unknown")")
                throw MealError.serverError("Unable to analyze your meal. Please try again.")
            }

            let result = try JSONDecoder().decode(AnalysisResult.self, from: data)

            if result.saved {
                // High confidence, auto-saved
                latestResult = result.toMeal()
            } else {
                // Needs clarification
                latestAnalysis = result
            }
        } catch {
            print("Analyze meal error: \(error)")
            self.error = (error as? MealError)?.errorDescription ?? "Unable to analyze your meal. Please try again."
        }

        isAnalyzing = false
    }

    // MARK: - Phase 2: Confirm Meal (re-calls Claude with answers, saves)

    /// Dry-run: re-call Claude with the user's answers and return the refined estimate
    /// WITHOUT saving. The review step displays these exact values so what the user sees
    /// matches what a subsequent save will persist verbatim. Returns nil on failure.
    func previewMeal(
        imageData: Data?,
        mimeType: String?,
        description: String,
        analysis: AnalysisResult,
        answers: [String: String],
        mealType: String?,
        idToken: String
    ) async -> AnalysisResult? {
        error = nil
        do {
            let body = try confirmBody(
                description: description, analysis: analysis, answers: answers,
                mealType: mealType, imageData: imageData, mimeType: mimeType, dryRun: true
            )
            let data = try await postConfirm(body: body, idToken: idToken)
            return try JSONDecoder().decode(AnalysisResult.self, from: data)
        } catch is CancellationError {
            return nil
        } catch let urlError as URLError where urlError.code == .cancelled {
            // SwiftUI cancelled the .task (user left review / changed answers) — not a failure.
            return nil
        } catch {
            print("Preview meal error: \(error)")
            self.error = (error as? MealError)?.errorDescription ?? "Unable to refine your meal. Please try again."
            return nil
        }
    }

    func confirmMeal(
        imageData: Data?,
        mimeType: String?,
        description: String,
        analysis: AnalysisResult,
        answers: [String: String],
        mealType: String?,
        idToken: String
    ) async {
        guard !isConfirming else { return }
        isConfirming = true
        error = nil

        do {
            let body = try confirmBody(
                description: description, analysis: analysis, answers: answers,
                mealType: mealType, imageData: imageData, mimeType: mimeType, dryRun: false
            )
            let data = try await postConfirm(body: body, idToken: idToken)
            let result = try JSONDecoder().decode(AnalysisResult.self, from: data)
            latestResult = result.toMeal()
            latestAnalysis = nil
        } catch {
            print("Confirm meal error: \(error)")
            self.error = (error as? MealError)?.errorDescription ?? "Unable to save your meal. Please try again."
        }

        isConfirming = false
    }

    // MARK: - Confirm request helpers

    private func confirmBody(
        description: String,
        analysis: AnalysisResult,
        answers: [String: String],
        mealType: String?,
        imageData: Data?,
        mimeType: String?,
        dryRun: Bool
    ) throws -> [String: Any] {
        var body: [String: Any] = [
            "description": description,
            "answers": answers,
        ]
        if dryRun {
            body["dryRun"] = true
        }
        if let mealType {
            body["mealType"] = mealType
        }

        // Encode analysis as nested dict
        let analysisData = try JSONEncoder().encode(analysis)
        let analysisDict = try JSONSerialization.jsonObject(with: analysisData) as? [String: Any] ?? [:]
        body["analysis"] = analysisDict

        if let imageData {
            body["imageBase64"] = imageData.base64EncodedString()
            body["mimeType"] = mimeType ?? "image/jpeg"
        }
        return body
    }

    private func postConfirm(body: [String: Any], idToken: String) async throws -> Data {
        guard let url = URL(string: "\(Self.apiBaseURL)/meals/confirm") else {
            throw MealError.invalidResponse
        }

        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("Bearer \(idToken)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue(Self.deviceTimezone, forHTTPHeaderField: "X-Timezone")
        request.timeoutInterval = 30
        request.httpBody = try JSONSerialization.data(withJSONObject: body)

        let (data, response) = try await URLSession.shared.data(for: request)

        guard let httpResponse = response as? HTTPURLResponse else {
            throw MealError.invalidResponse
        }
        guard httpResponse.statusCode == 200 else {
            let errorBody = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
            print("Confirm meal error \(httpResponse.statusCode): \(errorBody?["error"] as? String ?? "unknown")")
            throw MealError.serverError("Unable to save your meal. Please try again.")
        }
        return data
    }
}

enum MealError: LocalizedError {
    case invalidResponse
    case serverError(String)

    var errorDescription: String? {
        switch self {
        case .invalidResponse: return "Something went wrong. Please try again."
        case .serverError(let msg): return msg
        }
    }
}
