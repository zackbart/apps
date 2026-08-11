import Foundation

@Observable @MainActor
final class MealService {
    /// Every meal we know about, newest first — the same order the server returns.
    /// Written only through `replaceAll` / `upsert` / `remove` so the derived
    /// collections below stay in sync.
    private(set) var allMeals: [Meal] = []
    private(set) var todayMeals: [Meal] = []
    /// Past meals sorted by frequency (most logged first), most recent instance of
    /// each, excluding names already logged today. Recomputed on change rather than
    /// on every Today body evaluation.
    private(set) var frequentMeals: [Meal] = []
    /// Bumped whenever the meal collections change, so views can rebuild derived
    /// state (day groups) without diffing the whole array.
    private(set) var revision = 0

    var isAnalyzing = false
    var isConfirming = false
    /// The open draft awaiting clarification. Only the opaque draft id matters to us —
    /// the server holds the analysis state.
    var latestDraft: MealDraftResponse?
    var latestResult: Meal?
    var error: String?
    var deleteError: String?
    var relogError: String?

    @ObservationIgnored private let gate = RefreshGate()

    private static let maxImageBytes = 4 * 1024 * 1024 // 4 MB

    static var apiBaseURL: String { Config.apiBaseURL }
    private static var deviceTimezone: String { TimeZone.current.identifier }

    // MARK: - Loading

    /// Full download of the meal history. Skipped when the cache is still fresh unless
    /// `force` is set (pull-to-refresh, or reconciling after a failed local merge).
    func refreshMeals(force: Bool = false) async {
        await gate.perform(force: force) { [weak self] isCurrent in
            do {
                let meals = try await APIClient.get("/meals?limit=5000", as: [Meal].self)
                guard let self, isCurrent() else { return false }
                self.replaceAll(meals)
                self.error = nil
                return true
            } catch {
                guard let self, isCurrent() else { return false }
                print("Meals refresh error: \(error)")
                self.error = "Unable to load your meals. Please try again."
                return false
            }
        }
    }

    /// Clear cached state on sign-out / account switch so a late response from the
    /// previous session can't repopulate it.
    func reset() {
        gate.invalidate()
        latestDraft = nil
        latestResult = nil
        error = nil
        deleteError = nil
        relogError = nil
        isAnalyzing = false
        isConfirming = false
        replaceAll([])
    }

    // MARK: - Local state maintenance

    /// Replace the whole collection (server refresh, previews).
    func replaceAll(_ meals: [Meal]) {
        allMeals = meals.sorted { $0.timestamp > $1.timestamp }
        recomputeDerived()
    }

    /// Insert or replace a single meal from a mutation response — no refetch.
    private func upsert(_ meal: Meal) {
        guard let id = meal.id else { return }
        if let index = allMeals.firstIndex(where: { $0.id == id }) {
            allMeals[index] = meal
        } else {
            allMeals.append(meal)
        }
        allMeals.sort { $0.timestamp > $1.timestamp }
        recomputeDerived()
    }

    /// Drop a meal the server confirmed deleted — no refetch.
    private func remove(id: String) {
        allMeals.removeAll { $0.id == id }
        recomputeDerived()
    }

    private func recomputeDerived() {
        todayMeals = Self.filterToday(allMeals)
        frequentMeals = Self.computeFrequentMeals(all: allMeals, today: todayMeals)
        revision &+= 1
    }

    private static func filterToday(_ meals: [Meal]) -> [Meal] {
        let todayKey = DayBoundary.localDateKey(for: Date())
        let (start, end) = DayBoundary.todayQueryRange()
        return meals.filter { meal in
            // The server-assigned day bucket wins; fall back to a timestamp window
            // for rows logged before the time model.
            if let consumedDate = meal.consumedDate { return consumedDate == todayKey }
            return meal.timestamp >= start && meal.timestamp < end
        }
    }

    private static func computeFrequentMeals(all: [Meal], today: [Meal]) -> [Meal] {
        let todayNames = Set(today.map { normalizeKey($0.name) })

        // Count occurrences by normalized name
        var counts: [String: Int] = [:]
        var mostRecent: [String: Meal] = [:]
        for meal in all {
            let key = normalizeKey(meal.name)
            counts[key, default: 0] += 1
            if mostRecent[key] == nil {
                mostRecent[key] = meal
            }
        }

        // Show meals logged 2+ times, exclude today's, sort by frequency (most logged first)
        return counts
            .filter { $0.value >= 2 && !todayNames.contains($0.key) }
            .sorted { $0.value > $1.value }
            .prefix(10)
            .compactMap { mostRecent[$0.key] }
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

            // 404 means the row is already gone — the local copy is what's stale.
            guard httpResponse.statusCode == 200 || httpResponse.statusCode == 404 else {
                let errorBody = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
                print("Delete meal error \(httpResponse.statusCode): \(errorBody?["error"] as? String ?? "unknown")")
                throw MealError.serverError("Unable to delete this meal. Please try again.")
            }
            // The response only confirms the deletion, so drop the row locally.
            remove(id: mealId)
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

            // The endpoint returns the newly created copy — insert it instead of
            // re-downloading the history.
            guard let meal = try? JSONDecoder().decode(Meal.self, from: data) else {
                // Shape we didn't expect: fall back to a reconciling refresh.
                await refreshMeals(force: true)
                return true
            }
            upsert(meal)
            return true
        } catch {
            print("Relog meal error: \(error)")
            relogError = (error as? MealError)?.errorDescription ?? "Unable to re-log this meal. Please try again."
            return false
        }
    }

    // MARK: - Edit Meal

    /// Apply the edit sheet's two mutations in one pass: the time change (`PATCH`)
    /// first, then the free-text AI edit (`POST /edit`) — a failure in the AI step
    /// mustn't silently drop a time correction the user already made. Both endpoints
    /// return the updated row, so state is reconciled once at the end instead of
    /// re-downloading the history after each call.
    func applyEdits(mealId: String, consumedAt: Date?, prompt: String?, idToken: String) async throws {
        var updated: Meal?

        if let consumedAt {
            updated = try await patchMeal(mealId: mealId, body: ["consumedAt": DayBoundary.isoString(from: consumedAt)], idToken: idToken)
        }

        if let prompt, !prompt.isEmpty {
            do {
                updated = try await send(
                    "/meals/\(mealId)/edit", method: "POST", body: ["prompt": prompt], idToken: idToken,
                    failureMessage: "Unable to update this meal. Please try again."
                )
            } catch {
                // Keep the time change that already landed, then surface the failure.
                if let updated { upsert(updated) }
                throw error
            }
        }

        if let updated { upsert(updated) }
    }

    // MARK: - Update Meal (consumed time, meal type, name)

    @discardableResult
    func updateMeal(
        mealId: String,
        consumedAt: Date? = nil,
        mealType: String? = nil,
        name: String? = nil,
        idToken: String
    ) async throws -> Meal {
        var body: [String: Any] = [:]
        if let consumedAt { body["consumedAt"] = DayBoundary.isoString(from: consumedAt) }
        if let mealType { body["mealType"] = mealType }
        if let name { body["name"] = name }

        let meal = try await patchMeal(mealId: mealId, body: body, idToken: idToken)
        upsert(meal)
        return meal
    }

    /// `PATCH /meals/:id` without the local merge — callers decide when to reconcile.
    private func patchMeal(mealId: String, body: [String: Any], idToken: String) async throws -> Meal {
        guard !body.isEmpty else { throw MealError.invalidResponse }
        return try await send(
            "/meals/\(mealId)", method: "PATCH", body: body, idToken: idToken,
            timeout: 15, failureMessage: "Unable to update this meal. Please try again."
        )
    }

    // MARK: - Draft flow (analysis state lives on the server)

    /// Start a draft: the server analyzes and either saves outright (high confidence)
    /// or parks a draft with open questions. On success one of `latestResult` /
    /// `latestDraft` is set.
    func createDraft(
        imageData: Data?,
        mimeType: String?,
        description: String,
        consumedAt: Date? = nil,
        mealType: String? = nil,
        idToken: String
    ) async {
        isAnalyzing = true
        error = nil
        latestDraft = nil
        latestResult = nil

        do {
            var body: [String: Any] = ["description": description]
            try await attachImage(imageData, mimeType: mimeType, to: &body)
            if let consumedAt { body["consumedAt"] = DayBoundary.isoString(from: consumedAt) }
            if let mealType { body["mealType"] = mealType }

            let result: MealDraftResponse = try await send(
                "/meals/drafts", method: "POST", body: body, idToken: idToken,
                failureMessage: "Unable to analyze your meal. Please try again."
            )

            if result.needsClarification {
                latestDraft = result
            } else {
                guard let meal = result.toMeal() else { throw MealError.invalidResponse }
                latestResult = meal
                upsert(meal)
            }
        } catch {
            print("Create draft error: \(error)")
            self.error = (error as? MealError)?.errorDescription ?? "Unable to analyze your meal. Please try again."
        }

        isAnalyzing = false
    }

    /// Resolve a draft. Changed answers go to `/answers` (the server re-analyzes with
    /// them); no changes means the user accepted the assumptions, which is `/confirm`.
    /// Either way the server saves and drops the draft. Sets `latestResult` on success.
    ///
    /// The photo is deliberately not re-uploaded here. The draft carries the prior
    /// analysis server-side, which is what the refinement is anchored on, so re-sending
    /// several megabytes of base64 for the same meal buys nothing.
    func resolveDraft(
        draftId: String,
        answers: [String: String],
        mealType: String?,
        idToken: String
    ) async {
        guard !isConfirming else { return }
        isConfirming = true
        error = nil

        do {
            let saved: MealDraftResponse
            if answers.isEmpty {
                saved = try await send(
                    "/meals/drafts/\(draftId)/confirm", method: "POST", body: [:], idToken: idToken,
                    failureMessage: "Unable to save your meal. Please try again."
                )
            } else {
                saved = try await send(
                    "/meals/drafts/\(draftId)/answers", method: "POST", body: ["answers": answers], idToken: idToken,
                    failureMessage: "Unable to save your meal. Please try again."
                )
            }

            // Throwing here leaves the draft open so the user can retry.
            guard var meal = saved.toMeal() else { throw MealError.invalidResponse }
            latestDraft = nil
            // The draft endpoints reuse the meal type the draft was created with, so a
            // pick made during clarification is applied afterwards. A failure here still
            // leaves a correctly saved meal, just without the type.
            if let mealType, mealType != saved.mealType, let mealId = saved.id,
               let patched = try? await patchMeal(mealId: mealId, body: ["mealType": mealType], idToken: idToken) {
                meal = patched
            }
            // One reconciliation for the saved (and possibly re-typed) meal.
            upsert(meal)
            latestResult = meal
        } catch {
            print("Resolve draft error: \(error)")
            self.error = (error as? MealError)?.errorDescription ?? "Unable to save your meal. Please try again."
        }

        isConfirming = false
    }

    /// Discard an unresolved draft (the user cancelled out of clarification).
    func discardDraft(draftId: String, idToken: String) async {
        latestDraft = nil
        do {
            let _: DeletedResponse = try await send(
                "/meals/drafts/\(draftId)", method: "DELETE", body: nil, idToken: idToken,
                timeout: 15, failureMessage: "Unable to discard this draft."
            )
        } catch {
            // Nothing the user can act on — drafts are server-side scratch state.
            print("Discard draft error: \(error)")
        }
    }

    // MARK: - Request helpers

    private struct DeletedResponse: Decodable { let deleted: Bool? }

    private nonisolated static func encodeBody(_ body: [String: Any]) async throws -> Data {
        nonisolated(unsafe) let payload = body
        return try await Task.detached(priority: .userInitiated) {
            try JSONSerialization.data(withJSONObject: payload)
        }.value
    }

    /// Base64 of a 4MB JPEG is a ~5.5MB string; this service is `@MainActor`, so the
    /// encode is handed to `ImageUtils` (detached) instead of running on the UI thread.
    private func attachImage(_ imageData: Data?, mimeType: String?, to body: inout [String: Any]) async throws {
        guard let imageData else { return }
        guard imageData.count <= Self.maxImageBytes else {
            throw MealError.serverError("Image is too large. Please choose a smaller photo.")
        }
        body["imageBase64"] = await ImageUtils.base64(imageData)
        body["mimeType"] = mimeType ?? "image/jpeg"
    }

    private func send<T: Decodable>(
        _ path: String,
        method: String,
        body: [String: Any]?,
        idToken: String,
        timeout: TimeInterval = 30,
        failureMessage: String
    ) async throws -> T {
        guard let url = URL(string: "\(Self.apiBaseURL)\(path)") else {
            throw MealError.invalidResponse
        }

        var request = URLRequest(url: url)
        request.httpMethod = method
        request.setValue("Bearer \(idToken)", forHTTPHeaderField: "Authorization")
        request.setValue(Self.deviceTimezone, forHTTPHeaderField: "X-Timezone")
        request.timeoutInterval = timeout
        if let body {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            // Serializing a body with an embedded base64 image copies megabytes; keep
            // that off the main actor too.
            request.httpBody = try await Self.encodeBody(body)
        }

        let (data, response) = try await URLSession.shared.data(for: request)

        guard let httpResponse = response as? HTTPURLResponse else {
            throw MealError.invalidResponse
        }
        guard httpResponse.statusCode == 200 else {
            let errorBody = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
            print("\(method) \(path) failed \(httpResponse.statusCode): \(errorBody?["error"] as? String ?? "unknown")")
            throw MealError.serverError(failureMessage)
        }
        return try JSONDecoder().decode(T.self, from: data)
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
