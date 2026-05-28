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
        List {
            if !plannedService.upcoming.isEmpty {
                Section("Upcoming") {
                    ForEach(plannedService.upcoming) { workout in
                        PlannedWorkoutRow(
                            workout: workout,
                            onComplete: { Task { await plannedService.markCompleted(workout) } },
                            onConfirmSuggestion: { Task { await plannedService.confirmSuggestion(workout) } },
                            onDismissSuggestion: { Task { await plannedService.dismissSuggestion(workout) } }
                        )
                        .swipeActions(edge: .trailing, allowsFullSwipe: false) {
                            Button(role: .destructive) {
                                Task { await plannedService.delete(workout) }
                            } label: {
                                Label("Delete", systemImage: "trash")
                            }
                        }
                    }
                }
            }

            if !pastWorkouts.isEmpty {
                Section("Past") {
                    ForEach(pastWorkouts) { burn in
                        BurnRow(burn: burn)
                    }
                }
            }
        }
        .listStyle(.insetGrouped)
    }
}

private struct PlannedWorkoutRow: View {
    let workout: PlannedWorkout
    let onComplete: () -> Void
    let onConfirmSuggestion: () -> Void
    let onDismissSuggestion: () -> Void

    private var dayLabel: String {
        let calendar = Calendar.current
        if calendar.isDateInToday(workout.day) { return "Today" }
        if calendar.isDateInTomorrow(workout.day) { return "Tomorrow" }
        if calendar.isDateInYesterday(workout.day) { return "Yesterday" }
        let fmt = DateFormatter()
        fmt.dateFormat = "EEE, MMM d"
        return fmt.string(from: workout.day)
    }

    private var subtitle: String {
        var parts = [dayLabel]
        if let mins = workout.estimatedDurationMin, mins > 0 {
            parts.append("~\(mins) min")
        }
        if let note = workout.note, !note.isEmpty {
            parts.append(note)
        }
        return parts.joined(separator: " · ")
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.sm) {
            HStack(spacing: Spacing.sm) {
                Image(systemName: workout.workoutType.symbol)
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(.brand)
                    .frame(width: 36, height: 36)
                    .background(.brand.opacity(0.12), in: RoundedRectangle(cornerRadius: 10))

                VStack(alignment: .leading, spacing: 2) {
                    Text(workout.workoutType.displayName)
                        .font(.subheadline)
                        .fontWeight(.semibold)
                    Text(subtitle)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }

                Spacer(minLength: 0)

                if !workout.hasPendingSuggestion {
                    Button(action: onComplete) {
                        Image(systemName: "circle")
                            .font(.title3)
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
        .padding(.vertical, 2)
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
