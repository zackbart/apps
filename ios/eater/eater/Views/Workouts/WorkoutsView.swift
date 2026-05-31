import SwiftUI

struct WorkoutsView: View {
    @Environment(AuthService.self) private var auth
    @Environment(PlannedWorkoutService.self) private var plannedService
    @Environment(BurnService.self) private var burnService

    @State private var showPlanSheet = false

    private var pastWorkouts: [Burn] {
        burnService.allBurns.filter { $0.source == "healthkit" }
    }

    var body: some View {
        NavigationStack {
            Group {
                if plannedService.upcoming.isEmpty && pastWorkouts.isEmpty {
                    ContentUnavailableView {
                        Label("No Workouts Yet", systemImage: "figure.run")
                    } description: {
                        Text("Plan a workout to set an intention, or connect Apple Health to see your past workouts here.")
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
                    sectionCard(title: "Upcoming") {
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
                    sectionCard(title: "Past") {
                        rows(pastWorkouts.map(\.id)) { index in
                            BurnRow(burn: pastWorkouts[index])
                        }
                    }
                }
            }
            .padding(.vertical, Spacing.md)
        }
        .animation(.smooth, value: plannedService.upcoming.count)
    }

    // MARK: - Section scaffolding (mirrors the History tab's day cards)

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

    private var dayLabel: String {
        let calendar = Calendar.current
        if calendar.isDateInToday(workout.day) { return "Today" }
        if calendar.isDateInTomorrow(workout.day) { return "Tomorrow" }
        if calendar.isDateInYesterday(workout.day) { return "Yesterday" }
        let fmt = DateFormatter()
        fmt.dateFormat = "EEE, MMM d"
        return fmt.string(from: workout.day)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.sm) {
            HStack(spacing: Spacing.md) {
                Image(systemName: workout.workoutType.symbol)
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(.brand)
                    .frame(width: 36, height: 36)
                    .background(.brand.opacity(0.12), in: RoundedRectangle(cornerRadius: 10))

                VStack(alignment: .leading, spacing: Spacing.xs) {
                    Text(workout.workoutType.displayName)
                        .font(.body)
                        .fontWeight(.medium)
                        .lineLimit(1)

                    HStack(spacing: 6) {
                        Text(dayLabel)
                            .font(.caption)
                            .fontWeight(.medium)
                            .foregroundStyle(.brand)

                        if let mins = workout.estimatedDurationMin, mins > 0 {
                            Text("·").foregroundStyle(.quaternary)
                            Text("~\(mins) min")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        }
                    }
                    .lineLimit(1)

                    if let note = workout.note, !note.isEmpty {
                        Text(note)
                            .font(.caption)
                            .foregroundStyle(.secondary)
                            .lineLimit(2)
                    }
                }

                Spacer(minLength: Spacing.sm)

                if !workout.hasPendingSuggestion {
                    Button(action: onComplete) {
                        Image(systemName: "circle")
                            .font(.title2)
                            .foregroundStyle(.brand)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Mark \(workout.workoutType.displayName) complete")
                }
            }

            if workout.hasPendingSuggestion {
                suggestionPrompt
            }
        }
        .padding(Spacing.md)
        .contentShape(Rectangle())
        .contextMenu {
            if !workout.hasPendingSuggestion {
                Button {
                    onComplete()
                } label: {
                    Label("Mark Complete", systemImage: "checkmark.circle")
                }
            }
            Button(role: .destructive) {
                onDelete()
            } label: {
                Label("Delete", systemImage: "trash")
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

#Preview {
    WorkoutsView()
        .previewEnvironment()
}
