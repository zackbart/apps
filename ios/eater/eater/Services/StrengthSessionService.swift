import Foundation

@Observable @MainActor
final class StrengthSessionService {
    var sessions: [StrengthSession] = []
    var error: String?

    private var refreshTask: Task<Void, Never>?

    private static let dayFormatter: DateFormatter = {
        let f = DateFormatter()
        f.dateFormat = "yyyy-MM-dd"
        f.timeZone = .current
        return f
    }()

    private static let isoFormatter = ISO8601DateFormatter()

    // MARK: - Listening

    func listen(userId: String) {
        refreshTask?.cancel()
        refreshTask = Task { [weak self] in
            while !Task.isCancelled {
                await self?.refresh()
                try? await Task.sleep(for: .seconds(30))
            }
        }
    }

    func stopListening() {
        refreshTask?.cancel()
        refreshTask = nil
    }

    func refresh() async {
        do {
            sessions = try await APIClient.get("/strength-sessions?limit=5000", as: [StrengthSession].self)
        } catch {
            print("StrengthSessionService refresh error: \(error.localizedDescription)")
            self.error = "Couldn't load strength sessions."
        }
    }

    // MARK: - Mutations

    /// Writes a new `strength_sessions` document. The caller supplies a fully
    /// populated `StrengthSession` (userId/date/createdAt already set).
    /// Returns the new document ID, or nil + sets `error` on failure.
    @discardableResult
    func finish(_ session: StrengthSession) async -> String? {
        do {
            let id = UUID().uuidString.lowercased()
            var saved = session
            saved.id = id
            let _: StrengthSession = try await APIClient.send("/strength-sessions/\(id)", method: "PUT", body: saved)
            await refresh()
            return id
        } catch {
            print("StrengthSessionService finish error: \(error.localizedDescription)")
            self.error = "Couldn't save your session. Please try again."
            return nil
        }
    }

    // MARK: - Derived helpers

    /// Returns the sets for the named exercise from the most recent session that
    /// contains it. Name matching is case-insensitive and trimmed.
    func lastSets(forExerciseName name: String) -> [SessionSet]? {
        let normalized = name.trimmingCharacters(in: .whitespaces).lowercased()
        for session in sessions {
            if let exercise = session.exercises.first(where: {
                $0.name.trimmingCharacters(in: .whitespaces).lowercased() == normalized
            }) {
                return exercise.sets
            }
        }
        return nil
    }

    /// Returns true iff `est1RM` strictly exceeds the best Epley est-1RM for
    /// `exerciseName` across all loaded sessions — excluding `excludingSessionId`
    /// (the session being logged) — considering only sets with reps <= 12.
    func isPR(exerciseName: String, est1RM: Double, excludingSessionId: String?) -> Bool {
        let normalized = exerciseName.trimmingCharacters(in: .whitespaces).lowercased()
        var priorBest: Double = 0
        for session in sessions {
            if let excludeId = excludingSessionId, session.id == excludeId { continue }
            guard let exercise = session.exercises.first(where: {
                $0.name.trimmingCharacters(in: .whitespaces).lowercased() == normalized
            }) else { continue }
            let candidateSets = exercise.sets.filter { $0.reps <= 12 && $0.weightLb > 0 }
            let best = candidateSets
                .map { StrengthSession.epley1RM(weightLb: $0.weightLb, reps: $0.reps) }
                .max() ?? 0
            if best > priorBest { priorBest = best }
        }
        return est1RM > priorBest
    }

    /// All non-nil `appleBurnId` values across loaded sessions. Used to prevent
    /// a single HealthKit burn from being claimed by multiple sessions.
    var attachedBurnIds: Set<String> {
        Set(sessions.compactMap { $0.appleBurnId })
    }
}
