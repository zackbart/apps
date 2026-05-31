import SwiftUI

// MARK: - Logger Source

/// Identifies how the set logger was launched.
enum LoggerSource: Identifiable {
    case planned(PlannedWorkout)
    case adHoc

    var id: String {
        switch self {
        case .planned(let w): return "planned-\(w.id ?? w.createdAt)"
        case .adHoc: return "adhoc"
        }
    }

    var plannedWorkout: PlannedWorkout? {
        if case .planned(let w) = self { return w }
        return nil
    }
}

// MARK: - Live Session Model

/// In-memory mutable state for an in-progress workout. Reference type so
/// SwiftUI bindings into nested sets work without value-copy surprises (R6).
@Observable
final class LiveSession {
    var exercises: [LiveExercise]
    let startedAt: Date

    init(source: LoggerSource) {
        startedAt = Date()
        switch source {
        case .planned(let workout):
            exercises = workout.strengthPlan?.exercises.map { planned in
                LiveExercise(
                    name: planned.name,
                    sets: planned.sets.isEmpty
                        ? [LiveSet(weightLb: planned.sets.first?.targetWeightLb ?? 0,
                                  reps: planned.sets.first?.targetReps ?? 5)]
                        : planned.sets.map { s in
                            LiveSet(weightLb: s.targetWeightLb ?? 0, reps: s.targetReps ?? 5)
                        }
                )
            } ?? []
        case .adHoc:
            exercises = []
        }
    }

    /// Sum of (reps × weightLb) for all done sets.
    var totalVolumeLb: Double {
        exercises.reduce(0.0) { total, ex in
            total + ex.sets.filter(\.done).reduce(0.0) { $0 + Double($1.reps) * $1.weightLb }
        }
    }

    /// Whether any set has been marked done.
    var hasAnyDoneSet: Bool {
        exercises.contains { ex in ex.sets.contains(where: \.done) }
    }
}

@Observable
final class LiveExercise: Identifiable {
    let id = UUID()
    var name: String
    var sets: [LiveSet]

    init(name: String, sets: [LiveSet] = [LiveSet()]) {
        self.name = name
        self.sets = sets
    }
}

@Observable
final class LiveSet: Identifiable {
    let id = UUID()
    var weightLb: Double
    var reps: Int
    var rpe: Double?
    var done: Bool

    init(weightLb: Double = 0, reps: Int = 5, rpe: Double? = nil, done: Bool = false) {
        self.weightLb = weightLb
        self.reps = reps
        self.rpe = rpe
        self.done = done
    }
}

// MARK: - SetLoggerView

struct SetLoggerView: View {
    let source: LoggerSource

    @Environment(AuthService.self) private var auth
    @Environment(StrengthSessionService.self) private var strengthSessionService
    @Environment(PlannedWorkoutService.self) private var plannedService
    @Environment(BurnService.self) private var burnService
    @Environment(\.dismiss) private var dismiss

    @State private var live: LiveSession
    @State private var isSaving = false
    @State private var showCancelConfirm = false
    @State private var newExerciseName = ""
    @State private var showAddExercise = false
    @State private var expandedRPE: Set<UUID> = []

    private static let dayFormatter: DateFormatter = {
        let f = DateFormatter()
        f.dateFormat = "yyyy-MM-dd"
        f.timeZone = .current
        return f
    }()

    private static let isoFormatter = ISO8601DateFormatter()

    init(source: LoggerSource) {
        self.source = source
        _live = State(initialValue: LiveSession(source: source))
    }

    var body: some View {
        @Bindable var live = live
        NavigationStack {
            ZStack(alignment: .top) {
                Color.warmCream.ignoresSafeArea()
                VStack(spacing: 0) {
                    timerHeader
                    exerciseList
                }
            }
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { handleCancel() }
                        .foregroundStyle(Color.white)
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button {
                        Task { await handleFinish() }
                    } label: {
                        if isSaving {
                            ProgressView().tint(.white)
                        } else {
                            Text("Finish")
                                .fontWeight(.semibold)
                                .foregroundStyle(Color.white)
                        }
                    }
                    .disabled(isSaving || !live.hasAnyDoneSet)
                }
            }
            .toolbarBackground(Color.brand, for: .navigationBar)
            .toolbarBackground(.visible, for: .navigationBar)
            .confirmationDialog(
                "Discard this workout?",
                isPresented: $showCancelConfirm,
                titleVisibility: .visible
            ) {
                Button("Discard", role: .destructive) { dismiss() }
                Button("Keep Going", role: .cancel) {}
            } message: {
                Text("Your sets will not be saved.")
            }
            .alert("Add Exercise", isPresented: $showAddExercise) {
                TextField("Exercise name", text: $newExerciseName)
                Button("Add") { commitAddExercise() }
                Button("Cancel", role: .cancel) { newExerciseName = "" }
            }
        }
    }

    // MARK: - Timer Header

    private var timerHeader: some View {
        TimelineView(.periodic(from: live.startedAt, by: 1)) { context in
            let elapsed = context.date.timeIntervalSince(live.startedAt)
            VStack(spacing: Spacing.xs) {
                Text(formatElapsed(elapsed))
                    .font(.system(size: 36, weight: .bold, design: .monospaced))
                    .foregroundStyle(Color.white)
                    .monospacedDigit()
                volumeLabel
            }
            .frame(maxWidth: .infinity)
            .padding(.vertical, Spacing.md)
            .background(Color.brand)
        }
    }

    @ViewBuilder
    private var volumeLabel: some View {
        let vol = live.totalVolumeLb
        let allBodyweight = live.exercises
            .flatMap(\.sets)
            .filter(\.done)
            .allSatisfy { $0.weightLb == 0 }
        let hasDone = live.hasAnyDoneSet

        Group {
            if !hasDone {
                Text("No sets done yet")
                    .font(.caption)
                    .foregroundStyle(Color.white.opacity(0.7))
            } else if allBodyweight {
                Text("Bodyweight")
                    .font(.subheadline.weight(.medium))
                    .foregroundStyle(Color.white.opacity(0.9))
            } else {
                Text(String(format: "%.0f lb total volume", vol))
                    .font(.subheadline.weight(.medium))
                    .foregroundStyle(Color.white.opacity(0.9))
                    .monospacedDigit()
            }
        }
    }

    // MARK: - Exercise List

    private var exerciseList: some View {
        @Bindable var live = live
        return ScrollView {
            LazyVStack(spacing: Spacing.md) {
                ForEach($live.exercises) { $exercise in
                    ExerciseCard(
                        exercise: exercise,
                        expandedRPE: $expandedRPE,
                        lastSets: strengthSessionService.lastSets(forExerciseName: exercise.name)
                    )
                }

                // Add exercise button
                Button {
                    newExerciseName = ""
                    showAddExercise = true
                } label: {
                    Label("Add Exercise", systemImage: "plus.circle.fill")
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(Color.brand)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, Spacing.sm)
                        .background(Color.brand.opacity(0.08), in: RoundedRectangle(cornerRadius: CornerRadius.md))
                }
                .padding(.horizontal, Spacing.md)
            }
            .padding(.vertical, Spacing.md)
        }
    }

    // MARK: - Actions

    private func handleCancel() {
        if live.hasAnyDoneSet {
            showCancelConfirm = true
        } else {
            dismiss()
        }
    }

    private func handleFinish() async {
        guard let userId = auth.userId, !isSaving else { return }
        isSaving = true

        let now = Date()
        let elapsed = now.timeIntervalSince(live.startedAt)
        let durationMinutes = Int(elapsed / 60)
        let todayString = Self.dayFormatter.string(from: now)
        let createdAtString = Self.isoFormatter.string(from: now)

        // Build session exercises (only include exercises with >= 1 done set)
        let sessionExercises: [SessionExercise] = live.exercises.compactMap { ex in
            let doneSets = ex.sets.filter(\.done).map { s in
                SessionSet(
                    reps: s.reps,
                    weightLb: s.weightLb,
                    rpe: s.rpe,
                    completedAt: Self.isoFormatter.string(from: now)
                )
            }
            guard !doneSets.isEmpty else { return nil }
            return SessionExercise(name: ex.name, sets: doneSets)
        }

        // Compute total volume
        let totalVolume = sessionExercises.reduce(0.0) { total, ex in
            total + ex.sets.reduce(0.0) { $0 + Double($1.reps) * $1.weightLb }
        }

        // Best-effort Apple attach (R5/R12): scan allBurns for unclaimed HK strength burn
        let claimedIds = strengthSessionService.attachedBurnIds
        let twoHours: TimeInterval = 2 * 3600
        let appleBurnId = burnService.allBurns.first { burn in
            guard burn.source == "healthkit",
                  burn.activityName == "Strength Training",
                  let burnId = burn.id,
                  !claimedIds.contains(burnId)
            else { return false }
            let burnDate = DayBoundary.parseDate(from: burn.createdAt)
            return abs(burnDate.timeIntervalSince(live.startedAt)) <= twoHours
        }?.id

        let session = StrengthSession(
            userId: userId,
            plannedWorkoutId: source.plannedWorkout?.id,
            date: todayString,
            createdAt: createdAtString,
            durationMinutes: durationMinutes > 0 ? durationMinutes : nil,
            exercises: sessionExercises,
            totalVolumeLb: totalVolume,
            appleBurnId: appleBurnId
        )

        let sessionId = await strengthSessionService.finish(session)

        if let sessionId, let plan = source.plannedWorkout {
            await plannedService.completeWithSession(plan, sessionId: sessionId)
        }

        isSaving = false
        dismiss()
    }

    private func commitAddExercise() {
        let trimmed = newExerciseName.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { newExerciseName = ""; return }
        live.exercises.append(LiveExercise(name: trimmed))
        newExerciseName = ""
    }

    // MARK: - Helpers

    private func formatElapsed(_ interval: TimeInterval) -> String {
        let total = Int(interval)
        let h = total / 3600
        let m = (total % 3600) / 60
        let s = total % 60
        if h > 0 {
            return String(format: "%d:%02d:%02d", h, m, s)
        } else {
            return String(format: "%02d:%02d", m, s)
        }
    }
}

// MARK: - Exercise Card

private struct ExerciseCard: View {
    @Bindable var exercise: LiveExercise
    @Binding var expandedRPE: Set<UUID>
    let lastSets: [SessionSet]?

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.sm) {
            // Exercise name header
            HStack {
                Text(exercise.name)
                    .font(.headline)
                    .foregroundStyle(Color(red: 0.18, green: 0.18, blue: 0.15))
                Spacer()
            }

            // Last time hint
            if let lastSets, !lastSets.isEmpty {
                lastTimeHint(lastSets)
            }

            // Set rows
            VStack(spacing: Spacing.xs) {
                ForEach(Array(exercise.sets.enumerated()), id: \.element.id) { index, set in
                    SetRow(
                        set: set,
                        index: index + 1,
                        showRPE: expandedRPE.contains(set.id),
                        onToggleRPE: {
                            if expandedRPE.contains(set.id) {
                                expandedRPE.remove(set.id)
                            } else {
                                expandedRPE.insert(set.id)
                            }
                        }
                    )
                }
            }

            // Add set button
            Button {
                let last = exercise.sets.last
                exercise.sets.append(LiveSet(
                    weightLb: last?.weightLb ?? 0,
                    reps: last?.reps ?? 5
                ))
            } label: {
                Label("Add Set", systemImage: "plus")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(Color.brand)
            }
            .padding(.top, Spacing.xs)
        }
        .padding(Spacing.md)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color(red: 1, green: 0.99, blue: 0.975), in: RoundedRectangle(cornerRadius: CornerRadius.lg))
        .overlay(
            RoundedRectangle(cornerRadius: CornerRadius.lg)
                .strokeBorder(Color(red: 0.87, green: 0.83, blue: 0.78), lineWidth: 0.5)
        )
        .shadow(color: .black.opacity(0.04), radius: 6, x: 0, y: 2)
        .padding(.horizontal, Spacing.md)
    }

    @ViewBuilder
    private func lastTimeHint(_ sets: [SessionSet]) -> some View {
        let parts = sets.prefix(5).map { s -> String in
            if s.weightLb > 0 {
                return String(format: "%.0f×%d", s.weightLb, s.reps)
            } else {
                return "BW×\(s.reps)"
            }
        }
        Text("Last · \(parts.joined(separator: ", "))")
            .font(.caption)
            .foregroundStyle(Color(red: 0.45, green: 0.42, blue: 0.37))
    }
}

// MARK: - Set Row

private struct SetRow: View {
    @Bindable var set: LiveSet
    let index: Int
    let showRPE: Bool
    let onToggleRPE: () -> Void

    var body: some View {
        HStack(spacing: Spacing.sm) {
            // Set number
            Text("\(index)")
                .font(.caption.weight(.semibold))
                .foregroundStyle(Color(red: 0.45, green: 0.42, blue: 0.37))
                .frame(width: 20)

            // Weight field
            VStack(spacing: 2) {
                TextField("0", value: $set.weightLb, format: .number)
                    .keyboardType(.decimalPad)
                    .multilineTextAlignment(.center)
                    .font(.system(size: 17, weight: .semibold).monospacedDigit())
                    .frame(width: 72)
                    .padding(.vertical, 6)
                    .background(
                        set.done
                            ? Color.brand.opacity(0.10)
                            : Color(red: 0.94, green: 0.91, blue: 0.87),
                        in: RoundedRectangle(cornerRadius: CornerRadius.sm)
                    )
                Text("lb")
                    .font(.system(size: 10, weight: .medium))
                    .foregroundStyle(Color(red: 0.55, green: 0.52, blue: 0.47))
            }

            Text("×")
                .foregroundStyle(Color(red: 0.55, green: 0.52, blue: 0.47))

            // Reps field
            VStack(spacing: 2) {
                TextField("5", value: $set.reps, format: .number)
                    .keyboardType(.numberPad)
                    .multilineTextAlignment(.center)
                    .font(.system(size: 17, weight: .semibold).monospacedDigit())
                    .frame(width: 52)
                    .padding(.vertical, 6)
                    .background(
                        set.done
                            ? Color.brand.opacity(0.10)
                            : Color(red: 0.94, green: 0.91, blue: 0.87),
                        in: RoundedRectangle(cornerRadius: CornerRadius.sm)
                    )
                Text("reps")
                    .font(.system(size: 10, weight: .medium))
                    .foregroundStyle(Color(red: 0.55, green: 0.52, blue: 0.47))
            }

            // RPE toggle (compact)
            Button {
                onToggleRPE()
            } label: {
                Text(showRPE ? "RPE" : "RPE")
                    .font(.system(size: 10, weight: .semibold))
                    .foregroundStyle(showRPE ? Color.brand : Color(red: 0.65, green: 0.62, blue: 0.57))
                    .padding(.horizontal, 6)
                    .padding(.vertical, 4)
                    .background(
                        showRPE
                            ? Color.brand.opacity(0.12)
                            : Color(red: 0.90, green: 0.87, blue: 0.83),
                        in: Capsule()
                    )
            }

            Spacer()

            // Done toggle
            Button {
                withAnimation(.spring(duration: 0.25, bounce: 0.2)) {
                    set.done.toggle()
                }
            } label: {
                Image(systemName: set.done ? "checkmark.circle.fill" : "circle")
                    .font(.system(size: 26))
                    .foregroundStyle(set.done ? Color.brand : Color(red: 0.75, green: 0.72, blue: 0.68))
            }
            .buttonStyle(.plain)
        }
        .padding(.vertical, 4)
        .contentShape(Rectangle())

        if showRPE {
            HStack {
                Text("RPE")
                    .font(.caption.weight(.medium))
                    .foregroundStyle(Color(red: 0.45, green: 0.42, blue: 0.37))
                    .frame(width: 40, alignment: .trailing)
                Slider(value: Binding(
                    get: { set.rpe ?? 7.0 },
                    set: { set.rpe = $0 }
                ), in: 1...10, step: 0.5)
                .tint(Color.brand)
                Text(set.rpe.map { String(format: "%.1f", $0) } ?? "–")
                    .font(.caption.monospacedDigit().weight(.semibold))
                    .foregroundStyle(Color.brand)
                    .frame(width: 32, alignment: .trailing)
            }
            .padding(.horizontal, Spacing.sm)
            .padding(.bottom, Spacing.xs)
            .transition(.opacity.combined(with: .move(edge: .top)))
        }
    }
}

// MARK: - Preview

#Preview {
    SetLoggerView(source: .adHoc)
        .environment(AuthService())
        .environment(StrengthSessionService())
        .environment(PlannedWorkoutService())
        .environment(BurnService())
}
