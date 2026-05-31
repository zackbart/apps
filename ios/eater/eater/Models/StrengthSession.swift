import Foundation
import FirebaseFirestore

/// A completed strength-training session logged by the user. Written ONCE on
/// Finish (not persisted mid-session). All writes include `userId` to satisfy
/// Firestore create rules. Optional `appleBurnId` links to a HealthKit
/// "Strength Training" burn for calorie / HR data.
struct StrengthSession: Identifiable, Codable {
    @DocumentID var id: String?
    var userId: String
    /// Links back to the PlannedWorkout this session fulfilled, if any.
    var plannedWorkoutId: String?
    /// Logical day in YYYY-MM-DD (user's local timezone).
    var date: String
    /// ISO 8601 UTC timestamp of when the session was written.
    var createdAt: String
    /// Elapsed workout time in whole minutes (nil = not recorded).
    var durationMinutes: Int?
    var exercises: [SessionExercise]
    /// Sum of (reps × weightLb) across all completed sets.
    var totalVolumeLb: Double
    /// ID of a HealthKit "Strength Training" burn matched to this session.
    var appleBurnId: String?
}

/// All sets logged for one exercise within a session.
struct SessionExercise: Codable {
    var name: String
    var sets: [SessionSet]
}

/// One completed set.
struct SessionSet: Codable {
    var reps: Int
    var weightLb: Double
    /// Rate of Perceived Exertion 1–10, optional.
    var rpe: Double?
    /// ISO 8601 UTC timestamp when this specific set was completed.
    var completedAt: String?
}

// MARK: - Helpers

extension StrengthSession {

    /// Epley estimated 1-rep max: w × (1 + reps/30), rounded to the nearest lb.
    /// Reliable for sets of 1–12 reps; values above 12 are still calculated but
    /// should be interpreted loosely.
    static func epley1RM(weightLb: Double, reps: Int) -> Double {
        (weightLb * (1.0 + Double(reps) / 30.0)).rounded()
    }

    /// Total training volume for this session: sum of reps × weightLb across
    /// every set in every exercise. Bodyweight sets (weightLb == 0) contribute 0.
    var computedVolumeLb: Double {
        exercises.reduce(0.0) { total, exercise in
            total + exercise.sets.reduce(0.0) { $0 + Double($1.reps) * $1.weightLb }
        }
    }

    /// Estimated 1RM for the best set of a named exercise (case-insensitive,
    /// trimmed). Returns nil if the exercise isn't found or has no sets.
    ///
    /// Only sets with `reps <= 12` are considered for the Epley formula.
    /// If all sets exceed 12 reps the highest-reps set is used as a fallback.
    func bestEst1RM(forExercise name: String) -> Double? {
        let normalizedTarget = name.trimmingCharacters(in: .whitespaces).lowercased()
        guard let exercise = exercises.first(where: {
            $0.name.trimmingCharacters(in: .whitespaces).lowercased() == normalizedTarget
        }) else { return nil }

        let reliableSets = exercise.sets.filter { $0.reps <= 12 && $0.weightLb > 0 }
        let candidateSets = reliableSets.isEmpty
            ? exercise.sets.filter { $0.weightLb > 0 }
            : reliableSets

        return candidateSets
            .map { StrengthSession.epley1RM(weightLb: $0.weightLb, reps: $0.reps) }
            .max()
    }
}

extension SessionExercise {

    /// The best estimated 1RM across all sets in this exercise.
    var bestEst1RM: Double? {
        let reliableSets = sets.filter { $0.reps <= 12 && $0.weightLb > 0 }
        let candidateSets = reliableSets.isEmpty
            ? sets.filter { $0.weightLb > 0 }
            : reliableSets

        return candidateSets
            .map { StrengthSession.epley1RM(weightLb: $0.weightLb, reps: $0.reps) }
            .max()
    }

    /// Total volume for this single exercise (reps × weightLb across all sets).
    var totalVolumeLb: Double {
        sets.reduce(0.0) { $0 + Double($1.reps) * $1.weightLb }
    }
}
