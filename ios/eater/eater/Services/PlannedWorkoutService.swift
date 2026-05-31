import Foundation
import FirebaseFirestore

@Observable @MainActor
final class PlannedWorkoutService {
    var planned: [PlannedWorkout] = []
    var error: String?

    private var db: Firestore { Firestore.firestore() }
    private var listener: ListenerRegistration?
    private static let isoFormatter = ISO8601DateFormatter()
    private static let dayFormatter: DateFormatter = {
        let f = DateFormatter()
        f.dateFormat = "yyyy-MM-dd"
        f.timeZone = .current
        return f
    }()

    // MARK: - Listening

    func listen(userId: String) {
        listener?.remove()
        // Window the listener so it doesn't accumulate the user's entire history
        // forever. Upcoming plans are today-or-future; we keep ~90 days of past
        // (completed/skipped) plans, which is more than any current view reads.
        let cutoff = Calendar.current.date(byAdding: .day, value: -90, to: Date()) ?? Date()
        listener = db.collection("planned_workouts")
            .whereField("userId", isEqualTo: userId)
            .whereField("date", isGreaterThanOrEqualTo: Self.dayFormatter.string(from: cutoff))
            .order(by: "date")
            .addSnapshotListener { [weak self] snapshot, error in
                Task { @MainActor in
                    guard let self else { return }
                    if let error {
                        print("PlannedWorkoutService listener error: \(error.localizedDescription)")
                        return
                    }
                    guard let snapshot else { return }
                    self.planned = snapshot.documents.compactMap { try? $0.data(as: PlannedWorkout.self) }
                }
            }
    }

    func stopListening() {
        listener?.remove()
        listener = nil
    }

    // MARK: - Derived lists

    /// Scheduled workouts still awaiting completion, soonest first.
    var upcoming: [PlannedWorkout] {
        planned
            .filter { $0.plannedStatus == .planned }
            .sorted { $0.date < $1.date }
    }

    // MARK: - Mutations

    /// Returns true on success. Callers should keep their UI open on failure so
    /// the user's input isn't lost.
    @discardableResult
    func add(userId: String, type: WorkoutType, date: Date, estimatedDurationMin: Int?, note: String?, enduranceTarget: EnduranceTarget? = nil, plannedTime: String? = nil, strengthPlan: StrengthPlan? = nil) async -> Bool {
        var data: [String: Any] = [
            "userId": userId,
            "date": Self.dayFormatter.string(from: date),
            "type": type.rawValue,
            "status": PlannedWorkoutStatus.planned.rawValue,
            "createdAt": Self.isoFormatter.string(from: Date()),
        ]
        if let estimatedDurationMin, estimatedDurationMin > 0 {
            data["estimatedDurationMin"] = estimatedDurationMin
        }
        let trimmedNote = note?.trimmingCharacters(in: .whitespacesAndNewlines)
        if let trimmedNote, !trimmedNote.isEmpty {
            data["note"] = trimmedNote
        }
        let trimmedPlannedTime = plannedTime?.trimmingCharacters(in: .whitespacesAndNewlines)
        if let trimmedPlannedTime, !trimmedPlannedTime.isEmpty {
            data["plannedTime"] = trimmedPlannedTime
        }
        if let enduranceTarget {
            var etMap: [String: Any] = [:]
            if let distanceMeters = enduranceTarget.distanceMeters {
                etMap["distanceMeters"] = distanceMeters
            }
            if let targetPaceSecPerMi = enduranceTarget.targetPaceSecPerMi {
                etMap["targetPaceSecPerMi"] = targetPaceSecPerMi
            }
            if let goalTimeSec = enduranceTarget.goalTimeSec {
                etMap["goalTimeSec"] = goalTimeSec
            }
            if let kind = enduranceTarget.kind {
                etMap["kind"] = kind
            }
            if !etMap.isEmpty {
                data["enduranceTarget"] = etMap
            }
        }
        if let strengthPlan, !strengthPlan.exercises.isEmpty {
            let exercisesMap: [[String: Any]] = strengthPlan.exercises.map { exercise in
                let setsMap: [[String: Any]] = exercise.sets.map { set in
                    var setMap: [String: Any] = [:]
                    if let targetReps = set.targetReps {
                        setMap["targetReps"] = targetReps
                    }
                    if let targetWeightLb = set.targetWeightLb {
                        setMap["targetWeightLb"] = targetWeightLb
                    }
                    return setMap
                }
                return ["name": exercise.name, "sets": setsMap]
            }
            data["strengthPlan"] = ["exercises": exercisesMap]
        }

        do {
            try await db.collection("planned_workouts").addDocument(data: data)
            return true
        } catch {
            print("PlannedWorkout add error: \(error.localizedDescription)")
            self.error = "Couldn't save your planned workout. Please try again."
            return false
        }
    }

    /// Manual check-off.
    func markCompleted(_ workout: PlannedWorkout) async {
        guard let id = workout.id else { return }
        await update(id: id, [
            "status": PlannedWorkoutStatus.completed.rawValue,
            "completedAt": Self.isoFormatter.string(from: Date()),
            "suggestedBurnId": FieldValue.delete(),
        ])
    }

    /// Marks the workout completed and links the live-logged strength session.
    @discardableResult
    func completeWithSession(_ workout: PlannedWorkout, sessionId: String) async -> Bool {
        guard let id = workout.id else { return false }
        do {
            try await db.collection("planned_workouts").document(id).updateData([
                "status": PlannedWorkoutStatus.completed.rawValue,
                "completedAt": Self.isoFormatter.string(from: Date()),
                "strengthSessionId": sessionId,
            ])
            return true
        } catch {
            print("PlannedWorkout completeWithSession error: \(error.localizedDescription)")
            self.error = "Couldn't mark that workout complete. Please try again."
            return false
        }
    }

    /// User confirmed a suggested Health workout fulfilled this plan.
    func confirmSuggestion(_ workout: PlannedWorkout) async {
        guard let id = workout.id, let burnId = workout.suggestedBurnId else { return }
        await update(id: id, [
            "status": PlannedWorkoutStatus.completed.rawValue,
            "matchedBurnId": burnId,
            "completedAt": Self.isoFormatter.string(from: Date()),
            "suggestedBurnId": FieldValue.delete(),
        ])
    }

    /// User dismissed the suggestion; the plan stays open for manual check-off.
    func dismissSuggestion(_ workout: PlannedWorkout) async {
        guard let id = workout.id else { return }
        await update(id: id, ["suggestedBurnId": FieldValue.delete()])
    }

    /// Marks the workout as skipped; it drops out of `upcoming` automatically.
    @discardableResult
    func skip(_ workout: PlannedWorkout) async -> Bool {
        guard let id = workout.id else { return false }
        do {
            try await db.collection("planned_workouts").document(id).updateData([
                "status": PlannedWorkoutStatus.skipped.rawValue,
            ])
            return true
        } catch {
            print("PlannedWorkout skip error: \(error.localizedDescription)")
            self.error = "Couldn't skip that workout. Please try again."
            return false
        }
    }

    func delete(_ workout: PlannedWorkout) async {
        guard let id = workout.id else { return }
        do {
            try await db.collection("planned_workouts").document(id).delete()
        } catch {
            print("PlannedWorkout delete error: \(error.localizedDescription)")
            self.error = "Couldn't remove that workout. Please try again."
        }
    }

    private func update(id: String, _ data: [String: Any]) async {
        do {
            try await db.collection("planned_workouts").document(id).updateData(data)
        } catch {
            print("PlannedWorkout update error: \(error.localizedDescription)")
            self.error = "Couldn't update that workout. Please try again."
        }
    }
}
