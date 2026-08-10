import Foundation

@Observable @MainActor
final class PlannedWorkoutService {
    var planned: [PlannedWorkout] = []
    var error: String?

    private var refreshTask: Task<Void, Never>?
    private static let isoFormatter = ISO8601DateFormatter()
    private static let dayFormatter: DateFormatter = {
        let formatter = DateFormatter()
        formatter.dateFormat = "yyyy-MM-dd"
        formatter.timeZone = .current
        return formatter
    }()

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
        let cutoff = Calendar.current.date(byAdding: .day, value: -90, to: Date()) ?? Date()
        let from = Self.dayFormatter.string(from: cutoff)
        do {
            planned = try await APIClient.get("/planned-workouts?from=\(from)", as: [PlannedWorkout].self)
        } catch {
            print("PlannedWorkout refresh error: \(error.localizedDescription)")
            self.error = "Couldn't load your planned workouts."
        }
    }

    var upcoming: [PlannedWorkout] {
        planned.filter { $0.plannedStatus == .planned }.sorted { $0.date < $1.date }
    }

    @discardableResult
    func add(
        userId: String,
        type: WorkoutType,
        date: Date,
        estimatedDurationMin: Int?,
        note: String?,
        enduranceTarget: EnduranceTarget? = nil,
        plannedTime: String? = nil,
        strengthPlan: StrengthPlan? = nil
    ) async -> Bool {
        let id = UUID().uuidString.lowercased()
        let workout = PlannedWorkout(
            id: id,
            userId: userId,
            date: Self.dayFormatter.string(from: date),
            type: type.rawValue,
            estimatedDurationMin: estimatedDurationMin,
            note: note?.trimmingCharacters(in: .whitespacesAndNewlines),
            status: PlannedWorkoutStatus.planned.rawValue,
            matchedBurnId: nil,
            suggestedBurnId: nil,
            createdAt: Self.isoFormatter.string(from: Date()),
            completedAt: nil,
            enduranceTarget: enduranceTarget,
            plannedTime: plannedTime?.trimmingCharacters(in: .whitespacesAndNewlines),
            strengthPlan: strengthPlan,
            strengthSessionId: nil
        )
        return await save(workout)
    }

    func markCompleted(_ workout: PlannedWorkout) async {
        var updated = workout
        updated.status = PlannedWorkoutStatus.completed.rawValue
        updated.completedAt = Self.isoFormatter.string(from: Date())
        updated.suggestedBurnId = nil
        _ = await save(updated)
    }

    @discardableResult
    func completeWithSession(_ workout: PlannedWorkout, sessionId: String) async -> Bool {
        var updated = workout
        updated.status = PlannedWorkoutStatus.completed.rawValue
        updated.completedAt = Self.isoFormatter.string(from: Date())
        updated.strengthSessionId = sessionId
        return await save(updated)
    }

    func confirmSuggestion(_ workout: PlannedWorkout) async {
        var updated = workout
        updated.status = PlannedWorkoutStatus.completed.rawValue
        updated.matchedBurnId = workout.suggestedBurnId
        updated.completedAt = Self.isoFormatter.string(from: Date())
        updated.suggestedBurnId = nil
        _ = await save(updated)
    }

    func dismissSuggestion(_ workout: PlannedWorkout) async {
        var updated = workout
        updated.suggestedBurnId = nil
        _ = await save(updated)
    }

    @discardableResult
    func skip(_ workout: PlannedWorkout) async -> Bool {
        var updated = workout
        updated.status = PlannedWorkoutStatus.skipped.rawValue
        return await save(updated)
    }

    func delete(_ workout: PlannedWorkout) async {
        guard let id = workout.id else { return }
        do {
            try await APIClient.delete("/planned-workouts/\(id)")
            await refresh()
        } catch {
            print("PlannedWorkout delete error: \(error.localizedDescription)")
            self.error = "Couldn't remove that workout. Please try again."
        }
    }

    private func save(_ workout: PlannedWorkout) async -> Bool {
        guard let id = workout.id else { return false }
        do {
            let _: PlannedWorkout = try await APIClient.send("/planned-workouts/\(id)", method: "PUT", body: workout)
            await refresh()
            return true
        } catch {
            print("PlannedWorkout save error: \(error.localizedDescription)")
            self.error = "Couldn't save your planned workout. Please try again."
            return false
        }
    }
}
