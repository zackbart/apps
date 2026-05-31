import SwiftUI

struct WorkoutsView: View {
    @Environment(AuthService.self) private var auth
    @Environment(PlannedWorkoutService.self) private var plannedService
    @Environment(BurnService.self) private var burnService

    @State private var showPlanSheet = false

    /// Maps a synced Health workout's `activityName` (produced by
    /// `HealthKitService.workoutName`) back to the curated set we surface. Only
    /// runs, walks, and strength sessions appear on this tab for now; everything
    /// else still syncs and still counts toward the calorie budget — it's just
    /// not listed here.
    private static let supportedActivityNames: [String: WorkoutType] = [
        "Run": .run,
        "Walk": .walk,
        "Strength Training": .strength,
    ]

    private var pastWorkouts: [(burn: Burn, type: WorkoutType)] {
        burnService.allBurns.compactMap { burn in
            guard burn.source == "healthkit",
                  let type = Self.supportedActivityNames[burn.activityName] else { return nil }
            return (burn, type)
        }
    }

    var body: some View {
        NavigationStack {
            Group {
                if plannedService.upcoming.isEmpty && pastWorkouts.isEmpty {
                    ContentUnavailableView {
                        Label("No Workouts Yet", systemImage: "figure.run")
                    } description: {
                        Text("Plan a workout to set an intention, or connect Apple Health to see your runs, walks, and strength sessions here.")
                    } actions: {
                        Button("Plan a Workout") { showPlanSheet = true }
                            .buttonStyle(.borderedProminent)
                            .tint(.brand)
                    }
                } else {
                    workoutList
                }
            }
            .navigationTitle("Workouts")
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button {
                        showPlanSheet = true
                    } label: {
                        Image(systemName: "plus")
                    }
                    .accessibilityLabel("Plan a workout")
                }
            }
            .sheet(isPresented: $showPlanSheet) {
                PlanWorkoutSheet()
            }
        }
    }

    private var workoutList: some View {
        ScrollView {
            LazyVStack(spacing: Spacing.lg) {
                if !plannedService.upcoming.isEmpty {
                    sectionCard(title: "Planned") {
                        rows(plannedService.upcoming.map(\.id)) { index in
                            let workout = plannedService.upcoming[index]
                            PlannedWorkoutRow(
                                workout: workout,
                                onComplete: { Task { await plannedService.markCompleted(workout) } },
                                onConfirmSuggestion: { Task { await plannedService.confirmSuggestion(workout) } },
                                onDismissSuggestion: { Task { await plannedService.dismissSuggestion(workout) } },
                                onDelete: { Task { await plannedService.delete(workout) } }
                            )
                        }
                    }
                }

                if !pastWorkouts.isEmpty {
                    sectionCard(title: "Completed") {
                        rows(pastWorkouts.map(\.burn.id)) { index in
                            let entry = pastWorkouts[index]
                            CompletedWorkoutRow(burn: entry.burn, type: entry.type)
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
        _ ids: [String?],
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
    let onConfirmSuggestion: () -> Void
    let onDismissSuggestion: () -> Void
    let onDelete: () -> Void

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

            // A pending Health match needs a decision, so it stays visible
            // rather than hiding behind the disclosure chevron.
            if workout.hasPendingSuggestion {
                suggestionPrompt
                    .padding(.horizontal, Spacing.md)
                    .padding(.bottom, Spacing.md)
            }
        }
        .contextMenu {
            if !workout.hasPendingSuggestion {
                Button {
                    onComplete()
                } label: {
                    Label("Mark Complete", systemImage: "checkmark.circle")
                }
            }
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
                if !workout.hasPendingSuggestion {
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
    let burn: Burn
    let type: WorkoutType

    /// Smart date + time, e.g. "Today, 3:42 PM" / "Mon, May 26, 6:30 PM".
    private var whenLabel: String {
        let calendar = Calendar.current
        let time = burn.date.formatted(.dateTime.hour().minute())
        if calendar.isDateInToday(burn.date) { return "Today, \(time)" }
        if calendar.isDateInYesterday(burn.date) { return "Yesterday, \(time)" }
        let day = burn.date.formatted(.dateTime.weekday(.abbreviated).month(.abbreviated).day())
        return "\(day), \(time)"
    }

    private var stats: [ActivityStat] {
        var out: [ActivityStat] = [
            ActivityStat(value: "\(burn.calories)", label: "CAL", color: .burn, icon: "flame.fill")
        ]
        if let mins = burn.durationMinutes, mins > 0 {
            out.append(ActivityStat(value: "\(mins)m", label: "DURATION", color: .brand, icon: "clock.fill"))
        }
        if let meters = burn.distanceMeters, meters > 0 {
            out.append(ActivityStat(value: Self.formatDistance(meters), label: "DISTANCE", color: .carbs, icon: "ruler.fill"))
        }
        if let elev = burn.elevationGainMeters, elev > 0 {
            out.append(ActivityStat(value: Self.formatElevation(elev), label: "ELEV GAIN", color: .fat, icon: "mountain.2.fill"))
        }
        if let avg = burn.avgHeartRate, avg > 0 {
            out.append(ActivityStat(value: "\(avg)", label: "AVG BPM", color: .error, icon: "heart.fill"))
        }
        if let max = burn.maxHeartRate, max > 0 {
            out.append(ActivityStat(value: "\(max)", label: "MAX BPM", color: .error, icon: "heart.fill"))
        }
        return out
    }

    var body: some View {
        ActivityRow(
            icon: type.symbol,
            iconColor: .burn,
            title: burn.activityName,
            pills: [ActivityPill(text: whenLabel, color: .secondary, filled: false)],
            accent: "-\(burn.calories) kcal",
            accentColor: .burn
        ) {
            ActivityStatGrid(stats: stats)
        }
    }

    private static func formatDistance(_ meters: Double) -> String {
        Measurement(value: meters, unit: UnitLength.meters)
            .formatted(.measurement(width: .abbreviated, usage: .road))
    }

    private static func formatElevation(_ meters: Double) -> String {
        Measurement(value: meters, unit: UnitLength.meters)
            .formatted(.measurement(width: .abbreviated, usage: .general))
    }
}

#Preview {
    WorkoutsView()
        .previewEnvironment()
}
