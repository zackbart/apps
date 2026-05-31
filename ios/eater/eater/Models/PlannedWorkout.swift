import Foundation
import FirebaseFirestore

/// Curated set of workout types the user can schedule. Kept intentionally
/// small (no free text in v1). Each case maps to one or more
/// `HKWorkoutActivityType` values for suggest-match — that mapping lives in
/// `HealthKitService` so this model stays HealthKit-free.
enum WorkoutType: String, CaseIterable, Codable, Identifiable {
    case run
    case walk
    case hike
    case cycle
    case swim
    case strength
    case hiit
    case yoga
    case pilates
    case rowing
    case elliptical
    case dance
    case other

    var id: String { rawValue }

    /// The workout types a user can currently plan, and the only ones the
    /// Workouts tab surfaces. Health still syncs every activity (it all counts
    /// toward the calorie budget) — this is just the curated set we show and
    /// let people schedule for now. The full enum is kept so historical plans
    /// of other types still render.
    static let selectable: [WorkoutType] = [.run, .walk, .strength, .cycle, .hike]

    var displayName: String {
        switch self {
        case .run: return "Run"
        case .walk: return "Walk"
        case .hike: return "Hike"
        case .cycle: return "Cycle"
        case .swim: return "Swim"
        case .strength: return "Strength"
        case .hiit: return "HIIT"
        case .yoga: return "Yoga"
        case .pilates: return "Pilates"
        case .rowing: return "Rowing"
        case .elliptical: return "Elliptical"
        case .dance: return "Dance"
        case .other: return "Other"
        }
    }

    var symbol: String {
        switch self {
        case .run: return "figure.run"
        case .walk: return "figure.walk"
        case .hike: return "figure.hiking"
        case .cycle: return "figure.outdoor.cycle"
        case .swim: return "figure.pool.swim"
        case .strength: return "figure.strengthtraining.traditional"
        case .hiit: return "figure.highintensity.intervaltraining"
        case .yoga: return "figure.yoga"
        case .pilates: return "figure.pilates"
        case .rowing: return "figure.rower"
        case .elliptical: return "figure.elliptical"
        case .dance: return "figure.dance"
        case .other: return "figure.mixed.cardio"
        }
    }
}

/// Per-endurance-workout target. All fields optional so partial maps (e.g.
/// distance-only or MCP-planned kind-only) still decode cleanly without
/// dropping the whole PlannedWorkout.
struct EnduranceTarget: Codable {
    var distanceMeters: Double?
    var targetPaceSecPerMi: Int?
    var goalTimeSec: Int?
    /// Workout kind: "easy" | "tempo" | "intervals" | "long" | "race".
    /// Stored as String for forward-compat (unknown values render as nothing).
    var kind: String?

    /// Formatted display string. Pace takes precedence over goalTime when both
    /// are set. Examples: "5.0 mi @ 8:30", "5.0 mi", "8:30 /mi".
    var displaySummary: String? {
        let distStr: String? = distanceMeters.map { m in
            let miles = m / 1609.344
            return String(format: "%.1f mi", miles)
        }
        let paceStr: String? = targetPaceSecPerMi.map { secs in
            let m = secs / 60
            let s = secs % 60
            return String(format: "%d:%02d /mi", m, s)
        }
        let goalStr: String? = (targetPaceSecPerMi == nil ? goalTimeSec : nil).map { secs in
            let h = secs / 3600
            let m = (secs % 3600) / 60
            let s = secs % 60
            return h > 0
                ? String(format: "%d:%02d:%02d goal", h, m, s)
                : String(format: "%d:%02d goal", m, s)
        }

        switch (distStr, paceStr ?? goalStr) {
        case let (d?, p?): return "\(d) @ \(p)"
        case let (d?, nil): return d
        case let (nil, p?): return p
        default: return nil
        }
    }
}

/// Per-strength-workout plan. Sibling to EnduranceTarget — only present when
/// type == .strength. All sub-fields optional so partial MCP writes decode cleanly.
struct StrengthPlan: Codable {
    var exercises: [PlannedExercise]
}

/// A single planned exercise within a StrengthPlan.
struct PlannedExercise: Codable {
    var name: String
    var sets: [PlannedSet]
}

/// Target for one planned set — both fields optional for flexibility.
struct PlannedSet: Codable {
    var targetReps: Int?
    var targetWeightLb: Double?
}

enum PlannedWorkoutStatus: String, Codable {
    case planned
    case completed
    case skipped
}

struct PlannedWorkout: Identifiable, Codable {
    @DocumentID var id: String?
    var userId: String
    var date: String // logical day, YYYY-MM-DD in the user's tz
    var type: String // WorkoutType raw value
    var estimatedDurationMin: Int?
    var note: String?
    var status: String // planned | completed | skipped
    var matchedBurnId: String?
    var suggestedBurnId: String? // a Health workout that plausibly fulfills this plan, awaiting user confirm
    var createdAt: String // ISO 8601 UTC
    var completedAt: String?
    var enduranceTarget: EnduranceTarget?
    var plannedTime: String? // "HH:MM" local time-of-day, optional scheduling hint
    var strengthPlan: StrengthPlan?
    /// Links a completed plan to the StrengthSession doc that was logged for it.
    var strengthSessionId: String?

    var workoutType: WorkoutType { WorkoutType(rawValue: type) ?? .other }
    var plannedStatus: PlannedWorkoutStatus { PlannedWorkoutStatus(rawValue: status) ?? .planned }

    /// Whether a Health workout is awaiting the user's confirm-match decision.
    var hasPendingSuggestion: Bool {
        plannedStatus == .planned && (suggestedBurnId?.isEmpty == false)
    }

    /// The scheduled day parsed as a local Date (start of day).
    var day: Date {
        let fmt = DateFormatter()
        fmt.dateFormat = "yyyy-MM-dd"
        fmt.timeZone = .current
        return fmt.date(from: date) ?? Calendar.current.startOfDay(for: Date())
    }
}
