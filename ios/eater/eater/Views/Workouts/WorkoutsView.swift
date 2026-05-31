import SwiftUI

// MARK: - Merged completed model

/// A unified item for the Completed section — a HealthKit burn, a manually-
/// completed planned workout with no burn, or a logged strength session.
private enum CompletedItem: Identifiable {
    /// A HealthKit burn, optionally linked to its confirmed planned workout.
    case burn(Burn, WorkoutType, PlannedWorkout?)
    /// A completed plan with no matched burn and no logged strength session.
    case completedPlan(PlannedWorkout)
    /// A logged strength session, optionally linked to the plan it fulfilled.
    case strengthSession(StrengthSession, PlannedWorkout?)

    var id: String {
        switch self {
        case .burn(let b, _, _): return "burn-\(b.id ?? b.externalId ?? b.createdAt)"
        case .completedPlan(let p): return "plan-\(p.id ?? p.createdAt)"
        case .strengthSession(let s, _): return "session-\(s.id ?? s.createdAt)"
        }
    }

    /// Sort key: newest first.
    var sortDate: Date {
        switch self {
        case .burn(let b, _, _): return b.date
        case .completedPlan(let p):
            if let completedAt = p.completedAt {
                return DayBoundary.parseDate(from: completedAt)
            }
            return p.day
        case .strengthSession(let s, _):
            // createdAt is an ISO 8601 UTC string
            return DayBoundary.parseDate(from: s.createdAt)
        }
    }
}

// MARK: - WorkoutType icon fallback

private extension WorkoutType {
    /// Best-effort mapping from an arbitrary HealthKit `activityName` string
    /// (produced by `HealthKitService.workoutName`) to a known `WorkoutType`.
    /// Non-matched names fall back to `.other` rather than blanking.
    static func infer(from activityName: String) -> WorkoutType {
        switch activityName {
        case "Run", "Running": return .run
        case "Walk", "Walking": return .walk
        case "Hike", "Hiking": return .hike
        // HealthKitService emits "Ride" for .cycling
        case "Ride", "Cycle", "Cycling", "Outdoor Bike Ride", "Indoor Bike Ride": return .cycle
        case "Swim", "Swimming", "Pool Swim", "Open Water Swim": return .swim
        case "Strength Training", "Functional Strength Training",
             "Traditional Strength Training": return .strength
        case "HIIT", "High Intensity Interval Training": return .hiit
        case "Yoga": return .yoga
        case "Pilates": return .pilates
        case "Rowing", "Indoor Rowing", "Rowing Machine": return .rowing
        case "Elliptical", "Elliptical Trainer": return .elliptical
        case "Dance", "Cardio Dance": return .dance
        case "Stair Climbing": return .other
        case "Cross Training": return .other
        case "Cooldown": return .other
        default: return .other
        }
    }
}

// MARK: - Distance / pace helpers

private func formatMiles(_ meters: Double) -> String {
    let miles = meters / 1609.344
    if miles < 10 {
        return String(format: "%.1f mi", miles)
    } else {
        return String(format: "%.0f mi", miles)
    }
}

/// Format miles with always-1-decimal for reconciliation band context.
private func formatMilesExact(_ meters: Double) -> String {
    let miles = meters / 1609.344
    return String(format: "%.2f mi", miles)
}

private func formatPace(meters: Double, durationMinutes: Int) -> String? {
    guard meters > 0, durationMinutes > 0 else { return nil }
    let miles = meters / 1609.344
    let totalSec = Double(durationMinutes) * 60.0
    let secPerMile = totalSec / miles
    let mins = Int(secPerMile) / 60
    let secs = Int(secPerMile) % 60
    return String(format: "%d:%02d /mi", mins, secs)
}

/// Format pace from seconds-per-mile; rounded to nearest 5 sec for "about" feel.
private func formatPaceSec(_ secPerMile: Double) -> String {
    let rounded = Int(secPerMile)
    let mins = rounded / 60
    let secs = rounded % 60
    return String(format: "%d:%02d /mi", mins, secs)
}

private func formatElevationFt(_ meters: Double) -> String {
    let feet = meters * 3.28084
    return String(format: "%.0f ft", feet)
}

// MARK: - Main view

struct WorkoutsView: View {
    @Environment(AuthService.self) private var auth
    @Environment(PlannedWorkoutService.self) private var plannedService
    @Environment(BurnService.self) private var burnService
    @Environment(StrengthSessionService.self) private var strengthSessionService

    @State private var showPlanSheet = false
    /// Single logger source driving the fullScreenCover (R15 — one cover only).
    @State private var loggerSource: LoggerSource?

    /// Dictionary keyed by matchedBurnId for confirmed plans only.
    /// Suggested-but-unconfirmed plans (suggestedBurnId) are excluded — the
    /// suggestion-confirm prompt is the CTA for those.
    private var planByBurnId: [String: PlannedWorkout] {
        var dict: [String: PlannedWorkout] = [:]
        for plan in plannedService.planned {
            if let burnId = plan.matchedBurnId, !burnId.isEmpty {
                dict[burnId] = plan
            }
        }
        return dict
    }

    /// Dictionary keyed by id for plans that have a linked strength session.
    private var planById: [String: PlannedWorkout] {
        var dict: [String: PlannedWorkout] = [:]
        for plan in plannedService.planned {
            if let id = plan.id { dict[id] = plan }
        }
        return dict
    }

    private var completedItems: [CompletedItem] {
        let planLookup = planByBurnId
        let planByIdLookup = planById

        // R3: collect all appleBurnIds from strength sessions to suppress duplicate burn rows
        let attachedBurnIds = strengthSessionService.attachedBurnIds

        var items: [CompletedItem] = []

        // (i) HealthKit workout burns — exclude meal-derived "api" burns
        //     R3: also exclude burns whose id is claimed by a strength session
        for burn in burnService.allBurns where burn.source == "healthkit" {
            // R3 dedup: skip if this burn is already claimed by a strength session
            let burnId = burn.id ?? burn.externalId ?? ""
            if !burnId.isEmpty && attachedBurnIds.contains(burnId) { continue }

            let type = WorkoutType.infer(from: burn.activityName)
            let linkedPlan: PlannedWorkout? = burn.id.flatMap { planLookup[$0] }
                ?? burn.externalId.flatMap { planLookup[$0] }
            items.append(.burn(burn, type, linkedPlan))
        }

        // (ii) Completed plans with no matchedBurnId and no logged strength session
        //      R2 dedup: exclude plans whose strengthSessionId is non-empty (shown as their session)
        for plan in plannedService.planned
        where plan.plannedStatus == .completed
            && (plan.matchedBurnId == nil || plan.matchedBurnId?.isEmpty == true)
            && (plan.strengthSessionId == nil || plan.strengthSessionId?.isEmpty == true) {
            items.append(.completedPlan(plan))
        }

        // (iii) Strength sessions — link back to the plan that spawned them (if any)
        for session in strengthSessionService.sessions {
            let linkedPlan: PlannedWorkout? = session.plannedWorkoutId.flatMap { planByIdLookup[$0] }
            items.append(.strengthSession(session, linkedPlan))
        }

        // Sort newest first
        return items.sorted { $0.sortDate > $1.sortDate }
    }

    private var hasContent: Bool {
        !plannedService.upcoming.isEmpty || !completedItems.isEmpty
    }

    var body: some View {
        NavigationStack {
            Group {
                if !hasContent {
                    ContentUnavailableView {
                        Label("No Workouts Yet", systemImage: "figure.run")
                    } description: {
                        Text("Plan a workout to set an intention, or connect Apple Health to see your runs, walks, and strength sessions here.")
                    } actions: {
                        VStack(spacing: Spacing.sm) {
                            Button("Plan a Workout") { showPlanSheet = true }
                                .buttonStyle(.borderedProminent)
                                .tint(.brand)
                            Button("Log a Lift") { loggerSource = .adHoc }
                                .buttonStyle(.bordered)
                                .tint(.brand)
                        }
                    }
                } else {
                    workoutList
                }
            }
            .navigationTitle("Workouts")
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Menu {
                        Button {
                            showPlanSheet = true
                        } label: {
                            Label("Plan a Workout", systemImage: "plus.circle")
                        }
                        Button {
                            loggerSource = .adHoc
                        } label: {
                            Label("Log a Lift", systemImage: "figure.strengthtraining.traditional")
                        }
                    } label: {
                        Image(systemName: "plus")
                    }
                    .accessibilityLabel("Add workout")
                }
            }
            .sheet(isPresented: $showPlanSheet) {
                PlanWorkoutSheet()
            }
            // R15: single fullScreenCover for the set logger
            .fullScreenCover(item: $loggerSource) { source in
                SetLoggerView(source: source)
            }
        }
    }

    private var workoutList: some View {
        ScrollView {
            LazyVStack(spacing: Spacing.lg) {
                if !plannedService.upcoming.isEmpty {
                    sectionCard(title: "Planned") {
                        rows(plannedService.upcoming.compactMap(\.id)) { index in
                            let workout = plannedService.upcoming[index]
                            PlannedWorkoutRow(
                                workout: workout,
                                onComplete: { Task { await plannedService.markCompleted(workout) } },
                                onSkip: { Task { await plannedService.skip(workout) } },
                                onConfirmSuggestion: { Task { await plannedService.confirmSuggestion(workout) } },
                                onDismissSuggestion: { Task { await plannedService.dismissSuggestion(workout) } },
                                onDelete: { Task { await plannedService.delete(workout) } },
                                onStartLogger: { loggerSource = .planned(workout) }
                            )
                        }
                    }
                }

                if !completedItems.isEmpty {
                    sectionCard(title: "Completed") {
                        rows(completedItems.map { $0.id }) { index in
                            CompletedWorkoutRow(item: completedItems[index])
                        }
                    }
                }
            }
            .padding(.vertical, Spacing.md)
        }
        .animation(.smooth, value: plannedService.upcoming.count)
    }

    // MARK: - Section scaffolding (mirrors the Meals tab's day cards)

    @ViewBuilder
    private func sectionCard<Content: View>(
        title: String,
        @ViewBuilder content: () -> Content
    ) -> some View {
        VStack(alignment: .leading, spacing: Spacing.sm) {
            Text(title)
                .font(.headline)
                .padding(.horizontal, Spacing.md)

            VStack(spacing: 0) {
                content()
            }
            .background(.regularMaterial, in: RoundedRectangle(cornerRadius: CornerRadius.md))
            .padding(.horizontal)
        }
    }

    /// Renders rows for the given ids with hairline dividers between them
    /// (same treatment as DaySection's entry list).
    @ViewBuilder
    private func rows<Row: View>(
        _ ids: [String],
        @ViewBuilder row: @escaping (Int) -> Row
    ) -> some View {
        ForEach(Array(ids.enumerated()), id: \.offset) { index, _ in
            row(index)
            if index != ids.count - 1 {
                Divider()
                    .padding(.horizontal, Spacing.md)
            }
        }
    }
}

// MARK: - Planned workout row

private struct PlannedWorkoutRow: View {
    let workout: PlannedWorkout
    let onComplete: () -> Void
    let onSkip: () -> Void
    let onConfirmSuggestion: () -> Void
    let onDismissSuggestion: () -> Void
    let onDelete: () -> Void
    let onStartLogger: () -> Void

    @State private var showDeleteConfirmation = false

    private var dayLabel: String {
        let calendar = Calendar.current
        if calendar.isDateInToday(workout.day) { return "Today" }
        if calendar.isDateInTomorrow(workout.day) { return "Tomorrow" }
        if calendar.isDateInYesterday(workout.day) { return "Yesterday" }
        let fmt = DateFormatter()
        fmt.dateFormat = "EEE, MMM d"
        return fmt.string(from: workout.day)
    }

    private var pills: [ActivityPill] {
        var out = [ActivityPill(text: dayLabel, color: .brand)]
        if let mins = workout.estimatedDurationMin, mins > 0 {
            out.append(ActivityPill(text: "~\(mins) min", icon: "clock"))
        }
        return out
    }

    private var isStrength: Bool {
        workout.workoutType == .strength
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ActivityRow(
                icon: workout.workoutType.symbol,
                iconColor: .brand,
                title: workout.workoutType.displayName,
                pills: pills
            ) {
                expandedDetail
            }
            .swipeActions(edge: .leading, allowsFullSwipe: false) {
                if isStrength {
                    Button {
                        onStartLogger()
                    } label: {
                        Label("Start", systemImage: "play.fill")
                    }
                    .tint(.success)
                } else if !workout.hasPendingSuggestion {
                    Button {
                        onComplete()
                    } label: {
                        Label("Complete", systemImage: "checkmark.circle.fill")
                    }
                    .tint(.brand)
                }
            }
            .swipeActions(edge: .trailing, allowsFullSwipe: false) {
                Button {
                    showDeleteConfirmation = true
                } label: {
                    Label("Delete", systemImage: "trash")
                }
                .tint(.red)

                Button {
                    onSkip()
                } label: {
                    Label("Skip", systemImage: "forward.fill")
                }
                .tint(.secondary)
            }

            // A pending Health match needs a decision, so it stays visible
            // rather than hiding behind the disclosure chevron.
            if workout.hasPendingSuggestion {
                suggestionPrompt
                    .padding(.horizontal, Spacing.md)
                    .padding(.bottom, Spacing.md)
            }
        }
        .contextMenu {
            if isStrength {
                Button {
                    onStartLogger()
                } label: {
                    Label("Start Workout", systemImage: "play.fill")
                }
            }
            if !workout.hasPendingSuggestion && !isStrength {
                Button {
                    onComplete()
                } label: {
                    Label("Mark Complete", systemImage: "checkmark.circle")
                }
            }
            Button {
                onSkip()
            } label: {
                Label("Skip for Now", systemImage: "forward")
            }
            Divider()
            Button(role: .destructive) {
                showDeleteConfirmation = true
            } label: {
                Label("Delete", systemImage: "trash")
            }
        }
        .confirmationDialog(
            "Delete planned \(workout.workoutType.displayName)?",
            isPresented: $showDeleteConfirmation,
            titleVisibility: .visible
        ) {
            Button("Delete", role: .destructive) { onDelete() }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("This planned workout will be removed.")
        }
    }

    @ViewBuilder
    private var expandedDetail: some View {
        VStack(alignment: .leading, spacing: Spacing.sm) {
            if let note = workout.note, !note.isEmpty {
                Text(note)
                    .font(.callout)
                    .foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }

            HStack {
                // Strength gets a "Start" button; others get "Mark Complete"
                if isStrength {
                    Button(action: onStartLogger) {
                        Label("Start Workout", systemImage: "play.fill")
                            .font(.caption)
                            .fontWeight(.medium)
                            .padding(.horizontal, Spacing.sm)
                            .padding(.vertical, Spacing.xs)
                    }
                    .buttonStyle(.borderedProminent)
                    .buttonBorderShape(.capsule)
                    .tint(.success)
                } else if !workout.hasPendingSuggestion {
                    Button(action: onComplete) {
                        Label("Mark Complete", systemImage: "checkmark.circle.fill")
                            .font(.caption)
                            .fontWeight(.medium)
                            .padding(.horizontal, Spacing.sm)
                            .padding(.vertical, Spacing.xs)
                    }
                    .buttonStyle(.borderedProminent)
                    .buttonBorderShape(.capsule)
                    .tint(.brand)
                }

                Button(action: onSkip) {
                    Label("Skip for Now", systemImage: "forward")
                        .font(.caption)
                        .fontWeight(.medium)
                        .padding(.horizontal, Spacing.sm)
                        .padding(.vertical, Spacing.xs)
                }
                .buttonStyle(.bordered)
                .buttonBorderShape(.capsule)

                Spacer()
                Button(role: .destructive) {
                    showDeleteConfirmation = true
                } label: {
                    Label("Delete", systemImage: "trash")
                        .font(.caption)
                        .fontWeight(.medium)
                        .padding(.horizontal, Spacing.sm)
                        .padding(.vertical, Spacing.xs)
                }
                .buttonStyle(.bordered)
                .buttonBorderShape(.capsule)
                .tint(.red)
            }
        }
    }

    private var suggestionPrompt: some View {
        VStack(alignment: .leading, spacing: Spacing.sm) {
            Text("Did this complete your planned \(workout.workoutType.displayName)?")
                .font(.caption)
                .foregroundStyle(.secondary)

            HStack(spacing: Spacing.sm) {
                Button("Yes", action: onConfirmSuggestion)
                    .buttonStyle(.borderedProminent)
                    .controlSize(.small)
                    .tint(.brand)

                Button("Not this one", action: onDismissSuggestion)
                    .buttonStyle(.bordered)
                    .controlSize(.small)
            }
        }
        .padding(Spacing.sm)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(.brand.opacity(0.08), in: RoundedRectangle(cornerRadius: CornerRadius.md))
    }
}

// MARK: - Completed workout row

private struct CompletedWorkoutRow: View {
    @Environment(StrengthSessionService.self) private var strengthSessionService
    @Environment(BurnService.self) private var burnService

    let item: CompletedItem

    var body: some View {
        switch item {
        case .burn(let burn, let type, let linkedPlan):
            WorkoutBurnRow(burn: burn, type: type, linkedPlan: linkedPlan)
        case .completedPlan(let plan):
            CompletedPlanRow(plan: plan)
        case .strengthSession(let session, let linkedPlan):
            CompletedStrengthRow(
                session: session,
                linkedPlan: linkedPlan,
                strengthSessionService: strengthSessionService,
                burnService: burnService
            )
        }
    }
}

// MARK: Burn row (HealthKit)

private struct WorkoutBurnRow: View {
    let burn: Burn
    let type: WorkoutType
    let linkedPlan: PlannedWorkout?

    private var whenLabel: String {
        let calendar = Calendar.current
        let time = burn.date.formatted(.dateTime.hour().minute())
        if calendar.isDateInToday(burn.date) { return "Today, \(time)" }
        if calendar.isDateInYesterday(burn.date) { return "Yesterday, \(time)" }
        let day = burn.date.formatted(.dateTime.weekday(.abbreviated).month(.abbreviated).day())
        return "\(day), \(time)"
    }

    /// Effective duration in seconds — prefers durationSec, falls back to durationMinutes*60.
    private var effectiveDurationSec: Int? {
        if let d = burn.durationSec, d > 0 { return d }
        if let m = burn.durationMinutes, m > 0 { return m * 60 }
        return nil
    }

    private var distancePills: [ActivityPill] {
        var pills: [ActivityPill] = []
        if let meters = burn.distanceMeters, meters > 0 {
            pills.append(ActivityPill(text: formatMiles(meters), color: .carbs, icon: "ruler"))
            if let dSec = effectiveDurationSec, dSec > 0 {
                let miles = meters / 1609.344
                let secPerMile = Double(dSec) / miles
                pills.append(ActivityPill(text: "about \(formatPaceSec(secPerMile))", color: .secondary, icon: "stopwatch"))
            } else if let mins = burn.durationMinutes,
                      let pace = formatPace(meters: meters, durationMinutes: mins) {
                pills.append(ActivityPill(text: pace, color: .secondary, icon: "stopwatch"))
            }
        }
        return pills
    }

    private var pills: [ActivityPill] {
        var out = [ActivityPill(text: whenLabel, color: .secondary, filled: false)]
        out += distancePills
        return out
    }

    private var stats: [ActivityStat] {
        var out: [ActivityStat] = [
            ActivityStat(value: "\(burn.calories)", label: "CAL", color: .burn, icon: "flame.fill")
        ]
        if let dSec = effectiveDurationSec, dSec > 0 {
            let mins = dSec / 60
            out.append(ActivityStat(value: "\(mins)m", label: "DURATION", color: .brand, icon: "clock.fill"))
        } else if let mins = burn.durationMinutes, mins > 0 {
            out.append(ActivityStat(value: "\(mins)m", label: "DURATION", color: .brand, icon: "clock.fill"))
        }
        if let meters = burn.distanceMeters, meters > 0 {
            out.append(ActivityStat(
                value: formatMiles(meters),
                label: "DISTANCE",
                color: .carbs,
                icon: "ruler.fill"
            ))
            if let dSec = effectiveDurationSec, dSec > 0 {
                let miles = meters / 1609.344
                let secPerMile = Double(dSec) / miles
                out.append(ActivityStat(value: "about \(formatPaceSec(secPerMile))", label: "PACE", color: .secondary, icon: "stopwatch.fill"))
            } else if let mins = burn.durationMinutes,
                      let pace = formatPace(meters: meters, durationMinutes: mins) {
                out.append(ActivityStat(value: pace, label: "PACE", color: .secondary, icon: "stopwatch.fill"))
            }
        }
        if let elev = burn.elevationGainMeters, elev > 0 {
            out.append(ActivityStat(value: formatElevationFt(elev), label: "ELEV GAIN", color: .fat, icon: "mountain.2.fill"))
        }
        if let avg = burn.avgHeartRate, avg > 0 {
            out.append(ActivityStat(value: "\(avg)", label: "AVG BPM", color: .error, icon: "heart.fill"))
        }
        if let max = burn.maxHeartRate, max > 0 {
            out.append(ActivityStat(value: "\(max)", label: "MAX BPM", color: .error, icon: "heart.fill"))
        }
        if let cadence = burn.avgCadenceSpm, cadence > 0 {
            out.append(ActivityStat(value: "\(cadence)", label: "CADENCE (SPM)", color: .brand, icon: "metronome.fill"))
        }
        return out
    }

    var body: some View {
        ActivityRow(
            icon: type.symbol,
            iconColor: .burn,
            title: burn.activityName,
            pills: pills,
            accent: "-\(burn.calories) kcal",
            accentColor: .burn
        ) {
            VStack(alignment: .leading, spacing: Spacing.md) {
                ActivityStatGrid(stats: stats)
                reconciliationBand
                splitsView
            }
        }
    }

    // MARK: - Reconciliation band

    /// Renders only when: linked confirmed plan exists + enduranceTarget has
    /// at least one displayable field (distance/pace/goalTime). No band for
    /// kind-only targets or absent plans.
    @ViewBuilder
    private var reconciliationBand: some View {
        if let plan = linkedPlan,
           let target = plan.enduranceTarget,
           target.distanceMeters != nil || target.targetPaceSecPerMi != nil || target.goalTimeSec != nil {
            ReconciliationBand(burn: burn, target: target, effectiveDurationSec: effectiveDurationSec)
        }
    }

    // MARK: - Splits sub-view

    @ViewBuilder
    private var splitsView: some View {
        if let splits = burn.splits, !splits.isEmpty {
            SplitsView(splits: splits)
        }
    }
}

// MARK: - Completed Strength Session Row

private struct CompletedStrengthRow: View {
    let session: StrengthSession
    let linkedPlan: PlannedWorkout?
    let strengthSessionService: StrengthSessionService
    let burnService: BurnService

    private var whenLabel: String {
        let sessionDate = DayBoundary.parseDate(from: session.createdAt)
        let calendar = Calendar.current
        let time = sessionDate.formatted(.dateTime.hour().minute())
        if calendar.isDateInToday(sessionDate) { return "Today, \(time)" }
        if calendar.isDateInYesterday(sessionDate) { return "Yesterday, \(time)" }
        let day = sessionDate.formatted(.dateTime.weekday(.abbreviated).month(.abbreviated).day())
        return "\(day), \(time)"
    }

    /// Find the attached HealthKit burn for calories/HR display.
    private var attachedBurn: Burn? {
        guard let burnId = session.appleBurnId, !burnId.isEmpty else { return nil }
        return burnService.allBurns.first { $0.id == burnId || $0.externalId == burnId }
    }

    /// All volume is bodyweight (all weights are 0).
    private var isBodyweightSession: Bool {
        session.exercises.allSatisfy { ex in
            ex.sets.allSatisfy { $0.weightLb == 0 }
        }
    }

    private var pills: [ActivityPill] {
        var out = [ActivityPill(text: whenLabel, color: .secondary, filled: false)]
        if let mins = session.durationMinutes, mins > 0 {
            out.append(ActivityPill(text: "\(mins) min", icon: "clock"))
        }
        return out
    }

    private var summaryStats: [ActivityStat] {
        var out: [ActivityStat] = []

        // Volume — suppress or label as bodyweight when all weights are 0 (R16)
        if !isBodyweightSession && session.totalVolumeLb > 0 {
            let volStr = session.totalVolumeLb >= 1000
                ? String(format: "%.1fk lb", session.totalVolumeLb / 1000)
                : String(format: "%.0f lb", session.totalVolumeLb)
            out.append(ActivityStat(value: volStr, label: "VOLUME", color: .brand, icon: "scalemass.fill"))
        } else if isBodyweightSession {
            out.append(ActivityStat(value: "Bodyweight", label: "SESSION", color: .brand, icon: "figure.strengthtraining.traditional"))
        }

        // Duration
        if let mins = session.durationMinutes, mins > 0 {
            out.append(ActivityStat(value: "\(mins)m", label: "DURATION", color: .secondary, icon: "clock.fill"))
        }

        // Calories from attached burn (optional, warm)
        if let burn = attachedBurn {
            out.append(ActivityStat(value: "\(burn.calories)", label: "CAL (HK)", color: .burn, icon: "flame.fill"))
            if let avg = burn.avgHeartRate, avg > 0 {
                out.append(ActivityStat(value: "\(avg)", label: "AVG BPM", color: .fat, icon: "heart.fill"))
            }
        }

        return out
    }

    var body: some View {
        ActivityRow(
            icon: WorkoutType.strength.symbol,
            iconColor: .success,
            title: "Strength",
            pills: pills,
            accent: isBodyweightSession ? "Bodyweight" : (session.totalVolumeLb > 0 ? "\(Int(session.totalVolumeLb)) lb" : nil),
            accentColor: .success
        ) {
            VStack(alignment: .leading, spacing: Spacing.md) {
                if !summaryStats.isEmpty {
                    ActivityStatGrid(stats: summaryStats)
                }
                exerciseList
            }
        }
    }

    @ViewBuilder
    private var exerciseList: some View {
        VStack(alignment: .leading, spacing: Spacing.sm) {
            ForEach(Array(session.exercises.enumerated()), id: \.offset) { _, exercise in
                ExerciseSummaryRow(
                    exercise: exercise,
                    session: session,
                    strengthSessionService: strengthSessionService
                )
            }
        }
        .padding(Spacing.sm)
        .background(.success.opacity(0.06), in: RoundedRectangle(cornerRadius: CornerRadius.sm))
    }
}

// MARK: - Exercise Summary Row (per-exercise within a completed strength session)

private struct ExerciseSummaryRow: View {
    let exercise: SessionExercise
    let session: StrengthSession
    let strengthSessionService: StrengthSessionService

    /// "185 × 5, 5, 4" format
    private var setsLabel: String {
        guard !exercise.sets.isEmpty else { return "" }

        // Group consecutive sets with the same weight
        // For simplicity, show "weight × reps, reps, reps" grouped by weight
        // If mixed weights, show each set separately
        let allSameWeight = exercise.sets.allSatisfy { $0.weightLb == exercise.sets[0].weightLb }

        if allSameWeight {
            let weight = exercise.sets[0].weightLb
            let repsStr = exercise.sets.map { "\($0.reps)" }.joined(separator: ", ")
            if weight == 0 {
                return "BW × \(repsStr)"
            } else {
                let weightStr = weight.truncatingRemainder(dividingBy: 1) == 0
                    ? String(format: "%.0f", weight)
                    : String(format: "%.1f", weight)
                return "\(weightStr) × \(repsStr)"
            }
        } else {
            return exercise.sets.map { set in
                let wStr = set.weightLb == 0
                    ? "BW"
                    : (set.weightLb.truncatingRemainder(dividingBy: 1) == 0
                        ? String(format: "%.0f", set.weightLb)
                        : String(format: "%.1f", set.weightLb))
                return "\(wStr)×\(set.reps)"
            }.joined(separator: ", ")
        }
    }

    private var est1RM: Double? {
        exercise.bestEst1RM
    }

    private var isPR: Bool {
        guard let rm = est1RM, let topSet = exercise.sets.filter({ $0.reps <= 12 && $0.weightLb > 0 }).max(by: {
            StrengthSession.epley1RM(weightLb: $0.weightLb, reps: $0.reps) <
            StrengthSession.epley1RM(weightLb: $1.weightLb, reps: $1.reps)
        }) else { return false }
        _ = topSet  // used for guard
        return strengthSessionService.isPR(
            exerciseName: exercise.name,
            est1RM: rm,
            excludingSessionId: session.id
        )
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack(alignment: .center, spacing: Spacing.xs) {
                Text(exercise.name)
                    .font(.caption)
                    .fontWeight(.semibold)
                    .foregroundStyle(.primary)

                if isPR {
                    Text("PR")
                        .font(.caption2)
                        .fontWeight(.bold)
                        .foregroundStyle(.success)
                        .padding(.horizontal, 5)
                        .padding(.vertical, 1)
                        .background(.success.opacity(0.12), in: Capsule())
                }

                Spacer()

                if let rm = est1RM {
                    Text("~\(Int(rm)) lb e1RM")
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                        .monospacedDigit()
                }
            }

            Text(setsLabel)
                .font(.caption2)
                .foregroundStyle(.secondary)
                .monospacedDigit()
        }
    }
}

// MARK: - Reconciliation Band

private struct ReconciliationBand: View {
    let burn: Burn
    let target: EnduranceTarget
    let effectiveDurationSec: Int?

    /// Actual distance in meters from the burn (nil if not present).
    private var actualDistanceMeters: Double? {
        guard let d = burn.distanceMeters, d > 0 else { return nil }
        return d
    }

    /// Actual pace in sec/mi from burn data.
    private var actualPaceSecPerMi: Double? {
        guard let meters = actualDistanceMeters, meters > 0,
              let dSec = effectiveDurationSec, dSec > 0 else { return nil }
        let miles = meters / 1609.344
        return Double(dSec) / miles
    }

    /// Actual total duration in seconds.
    private var actualDurationSec: Int? {
        effectiveDurationSec
    }

    /// Whether the run met the distance target (within 2% tolerance for GPS drift).
    private func metDistance(_ planned: Double, actual: Double) -> Bool {
        actual >= planned * 0.98
    }

    /// Whether actual pace is at or better (faster) than planned.
    private func metPace(_ plannedSecPerMi: Int, actualSecPerMi: Double) -> Bool {
        actualSecPerMi <= Double(plannedSecPerMi) * 1.02 // 2% tolerance
    }

    /// Whether actual time is at or under goal.
    private func metGoalTime(_ goalSec: Int, actualSec: Int) -> Bool {
        actualSec <= goalSec
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.xs) {
            bandContent
        }
        .padding(Spacing.sm)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(.brand.opacity(0.08), in: RoundedRectangle(cornerRadius: CornerRadius.sm))
    }

    @ViewBuilder
    private var bandContent: some View {
        // Header row
        HStack(spacing: Spacing.xs) {
            Image(systemName: "arrow.left.arrow.right")
                .font(.caption2)
                .foregroundStyle(.brand)
            Text("Planned vs. Actual")
                .font(.caption)
                .fontWeight(.semibold)
                .foregroundStyle(.brand)
        }

        // Distance line
        if let plannedM = target.distanceMeters, plannedM > 0 {
            distanceLine(plannedM: plannedM)
        }

        // Pace line (pace takes precedence over goal time per spec)
        if let plannedPaceSec = target.targetPaceSecPerMi {
            paceLine(plannedPaceSec: plannedPaceSec)
        } else if let goalSec = target.goalTimeSec {
            goalTimeLine(goalSec: goalSec)
        }
    }

    @ViewBuilder
    private func distanceLine(plannedM: Double) -> some View {
        let plannedStr = formatMilesExact(plannedM)
        if let actualM = actualDistanceMeters {
            let actualStr = formatMilesExact(actualM)
            let met = metDistance(plannedM, actual: actualM)
            let deltaMiles = (actualM - plannedM) / 1609.344
            let deltaStr = deltaMiles >= 0
                ? String(format: "+%.2f mi", deltaMiles)
                : String(format: "%.2f mi", deltaMiles)

            HStack(spacing: Spacing.xs) {
                Image(systemName: met ? "checkmark.circle.fill" : "circle")
                    .font(.caption2)
                    .foregroundStyle(met ? .success : .secondary)
                Text("Distance: \(plannedStr) planned → \(actualStr) actual (\(deltaStr))")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
        } else {
            HStack(spacing: Spacing.xs) {
                Image(systemName: "circle")
                    .font(.caption2)
                    .foregroundStyle(.secondary)
                Text("Distance: \(plannedStr) planned")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
        }
    }

    @ViewBuilder
    private func paceLine(plannedPaceSec: Int) -> some View {
        let plannedStr = formatPaceSec(Double(plannedPaceSec))
        if let actualPaceSec = actualPaceSecPerMi {
            let met = metPace(plannedPaceSec, actualSecPerMi: actualPaceSec)
            let actualStr = "about \(formatPaceSec(actualPaceSec))"
            let deltaSec = actualPaceSec - Double(plannedPaceSec)
            let deltaStr = deltaSec <= 0
                ? String(format: "%.0f sec faster", abs(deltaSec))
                : String(format: "%.0f sec slower", deltaSec)

            HStack(spacing: Spacing.xs) {
                Image(systemName: met ? "checkmark.circle.fill" : "circle")
                    .font(.caption2)
                    .foregroundStyle(met ? .success : .secondary)
                Text("Pace: \(plannedStr) planned → \(actualStr) (\(deltaStr))")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
        } else {
            HStack(spacing: Spacing.xs) {
                Image(systemName: "circle")
                    .font(.caption2)
                    .foregroundStyle(.secondary)
                Text("Target pace: about \(plannedStr)")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
        }
    }

    @ViewBuilder
    private func goalTimeLine(goalSec: Int) -> some View {
        let h = goalSec / 3600
        let m = (goalSec % 3600) / 60
        let s = goalSec % 60
        let goalStr = h > 0
            ? String(format: "%d:%02d:%02d", h, m, s)
            : String(format: "%d:%02d", m, s)

        if let actualSec = actualDurationSec {
            let met = metGoalTime(goalSec, actualSec: actualSec)
            let ah = actualSec / 3600
            let am = (actualSec % 3600) / 60
            let as_ = actualSec % 60
            let actualStr = ah > 0
                ? String(format: "%d:%02d:%02d", ah, am, as_)
                : String(format: "%d:%02d", am, as_)
            let deltaSec = actualSec - goalSec
            let deltaStr = deltaSec <= 0
                ? String(format: "%d sec under", abs(deltaSec))
                : String(format: "%d sec over", deltaSec)

            HStack(spacing: Spacing.xs) {
                Image(systemName: met ? "checkmark.circle.fill" : "circle")
                    .font(.caption2)
                    .foregroundStyle(met ? .success : .secondary)
                Text("Goal time: \(goalStr) → \(actualStr) (\(deltaStr))")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
        } else {
            HStack(spacing: Spacing.xs) {
                Image(systemName: "circle")
                    .font(.caption2)
                    .foregroundStyle(.secondary)
                Text("Goal time: \(goalStr)")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
        }
    }
}

// MARK: - Splits View

private struct SplitsView: View {
    let splits: [WorkoutSplit]

    /// The full-mile splits (for equal-weight bar scaling); partial excluded.
    private var fullSplits: [WorkoutSplit] {
        // A full mile split has distanceMeters close to 1609.344 (within 5%)
        splits.filter { $0.distanceMeters >= 1609.344 * 0.95 }
    }

    /// The slowest pace among full splits (highest sec/mi = longest bar = 100%).
    private var maxPaceSecPerMi: Int {
        fullSplits.map(\.paceSecPerMi).max() ?? splits.map(\.paceSecPerMi).max() ?? 1
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.xs) {
            Text("Splits")
                .font(.caption)
                .fontWeight(.semibold)
                .foregroundStyle(.secondary)

            ForEach(splits, id: \.index) { split in
                SplitRow(split: split, maxPaceSecPerMi: maxPaceSecPerMi, isPartial: isPartial(split))
            }
        }
        .padding(Spacing.sm)
        .background(.carbs.opacity(0.06), in: RoundedRectangle(cornerRadius: CornerRadius.sm))
    }

    private func isPartial(_ split: WorkoutSplit) -> Bool {
        split.distanceMeters < 1609.344 * 0.95
    }
}

private struct SplitRow: View {
    let split: WorkoutSplit
    let maxPaceSecPerMi: Int
    let isPartial: Bool

    private var label: String {
        if isPartial {
            let miles = split.distanceMeters / 1609.344
            return String(format: "last %.1f mi", miles)
        }
        return "mi \(split.index)"
    }

    private var paceString: String {
        let m = split.paceSecPerMi / 60
        let s = split.paceSecPerMi % 60
        return String(format: "%d:%02d", m, s)
    }

    /// Bar fill ratio: faster splits get a narrower bar (inverted — shorter bar = faster).
    /// Partial splits are excluded from equal-weight scaling (shown at their true ratio,
    /// but capped at 1.0 so they never overflow).
    private var barFill: Double {
        guard maxPaceSecPerMi > 0 else { return 0 }
        return min(1.0, Double(split.paceSecPerMi) / Double(maxPaceSecPerMi))
    }

    var body: some View {
        HStack(spacing: Spacing.sm) {
            Text(label)
                .font(.caption2)
                .foregroundStyle(.secondary)
                .frame(width: 64, alignment: .leading)
                .monospacedDigit()

            GeometryReader { geo in
                ZStack(alignment: .leading) {
                    RoundedRectangle(cornerRadius: 3)
                        .fill(.carbs.opacity(0.15))
                    RoundedRectangle(cornerRadius: 3)
                        .fill(isPartial ? .brand.opacity(0.4) : .carbs.opacity(0.7))
                        .frame(width: geo.size.width * barFill)
                }
            }
            .frame(height: 8)

            Text(paceString)
                .font(.caption2)
                .fontWeight(.medium)
                .foregroundStyle(.primary)
                .monospacedDigit()
                .frame(width: 40, alignment: .trailing)
        }
    }
}

// MARK: Completed plan row (no burn — manually marked done)

private struct CompletedPlanRow: View {
    let plan: PlannedWorkout

    private var whenLabel: String {
        let calendar = Calendar.current
        // Prefer completedAt timestamp; fall back to logical day
        let date: Date
        if let completedAt = plan.completedAt {
            date = DayBoundary.parseDate(from: completedAt)
        } else {
            date = plan.day
        }
        if calendar.isDateInToday(date) { return "Today" }
        if calendar.isDateInYesterday(date) { return "Yesterday" }
        let fmt = DateFormatter()
        fmt.dateFormat = "EEE, MMM d"
        return fmt.string(from: date)
    }

    private var pills: [ActivityPill] {
        var out: [ActivityPill] = [
            ActivityPill(text: whenLabel, color: .secondary, filled: false)
        ]
        if let mins = plan.estimatedDurationMin, mins > 0 {
            out.append(ActivityPill(text: "~\(mins) min", color: .brand, icon: "clock"))
        }
        return out
    }

    var body: some View {
        ActivityRow(
            icon: plan.workoutType.symbol,
            iconColor: .brand,
            title: plan.workoutType.displayName,
            pills: pills,
            accent: "Logged",
            accentColor: Color(.systemBrown).opacity(0.75),
            isExpandable: plan.note != nil && plan.note?.isEmpty == false
        ) {
            if let note = plan.note, !note.isEmpty {
                Text(note)
                    .font(.callout)
                    .foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
    }
}

#Preview {
    WorkoutsView()
        .previewEnvironment()
}
