import SwiftUI

struct PlanWorkoutSheet: View {
    @Environment(AuthService.self) private var auth
    @Environment(PlannedWorkoutService.self) private var plannedService
    @Environment(\.dismiss) private var dismiss

    @State private var selectedType: WorkoutType = .run
    @State private var date: Date = Calendar.current.startOfDay(for: Date())
    @State private var durationText = ""
    @State private var note = ""
    @State private var isSaving = false
    @State private var saveError: String?

    // Endurance target state
    @State private var distanceMilesText = ""
    @State private var paceMode: PaceMode = .pace
    @State private var paceMinText = ""
    @State private var paceSecText = ""
    @State private var goalHourText = ""
    @State private var goalMinText = ""
    @State private var goalSecText = ""
    @State private var selectedKind: RunKind = .easy

    // Strength exercise state
    @State private var exerciseRows: [ExerciseRow] = []

    // Start time state
    @State private var hasStartTime = false
    @State private var startTime: Date = {
        // Default to 7:00 AM today
        var comps = Calendar.current.dateComponents([.year, .month, .day], from: Date())
        comps.hour = 7
        comps.minute = 0
        return Calendar.current.date(from: comps) ?? Date()
    }()

    private let columns = [GridItem(.adaptive(minimum: 84), spacing: Spacing.sm)]

    private static let timeFormatter: DateFormatter = {
        let f = DateFormatter()
        f.dateFormat = "HH:mm"
        f.timeZone = .current
        return f
    }()

    /// Endurance types: show the Target section for these
    private var isEnduranceType: Bool {
        switch selectedType {
        case .run, .walk, .cycle, .hike: return true
        default: return false
        }
    }

    var body: some View {
        NavigationStack {
            Form {
                Section("Type") {
                    LazyVGrid(columns: columns, spacing: Spacing.sm) {
                        ForEach(WorkoutType.selectable) { type in
                            typeChip(type)
                        }
                    }
                    .padding(.vertical, Spacing.xs)
                }

                Section("When") {
                    DatePicker(
                        "Day",
                        selection: $date,
                        in: Calendar.current.startOfDay(for: Date())...,
                        displayedComponents: .date
                    )

                    Toggle(isOn: $hasStartTime.animation()) {
                        Text("Start time")
                    }
                    .tint(Color.brand)

                    if hasStartTime {
                        DatePicker(
                            "Time",
                            selection: $startTime,
                            displayedComponents: .hourAndMinute
                        )
                    }
                }

                if selectedType == .strength {
                    Section("Exercises") {
                        ForEach($exerciseRows) { $row in
                            ExerciseRowView(row: $row)
                        }
                        .onDelete { indices in
                            exerciseRows.remove(atOffsets: indices)
                        }

                        Button {
                            exerciseRows.append(ExerciseRow())
                        } label: {
                            Label("Add exercise", systemImage: "plus.circle.fill")
                                .foregroundStyle(Color.brand)
                        }
                    }
                }

                if isEnduranceType {
                    Section("Target (optional)") {
                        // Distance in miles
                        HStack {
                            Text("Distance")
                            Spacer()
                            TextField("—", text: $distanceMilesText)
                                .keyboardType(.decimalPad)
                                .multilineTextAlignment(.trailing)
                                .frame(maxWidth: 80)
                            Text("mi")
                                .foregroundStyle(.secondary)
                        }

                        // Pace vs Goal time picker
                        Picker("", selection: $paceMode) {
                            Text("Pace").tag(PaceMode.pace)
                            Text("Goal time").tag(PaceMode.goalTime)
                        }
                        .pickerStyle(.segmented)
                        .listRowInsets(EdgeInsets(top: Spacing.sm, leading: Spacing.md, bottom: Spacing.sm, trailing: Spacing.md))

                        if paceMode == .pace {
                            HStack {
                                Text("Pace")
                                Spacer()
                                TextField("8", text: $paceMinText)
                                    .keyboardType(.numberPad)
                                    .multilineTextAlignment(.trailing)
                                    .frame(maxWidth: 36)
                                Text(":")
                                    .foregroundStyle(.secondary)
                                TextField("30", text: $paceSecText)
                                    .keyboardType(.numberPad)
                                    .multilineTextAlignment(.leading)
                                    .frame(maxWidth: 36)
                                Text("min/mi")
                                    .foregroundStyle(.secondary)
                            }
                        } else {
                            HStack {
                                Text("Goal time")
                                Spacer()
                                TextField("0", text: $goalHourText)
                                    .keyboardType(.numberPad)
                                    .multilineTextAlignment(.trailing)
                                    .frame(maxWidth: 28)
                                Text("h")
                                    .foregroundStyle(.secondary)
                                TextField("30", text: $goalMinText)
                                    .keyboardType(.numberPad)
                                    .multilineTextAlignment(.trailing)
                                    .frame(maxWidth: 36)
                                Text("m")
                                    .foregroundStyle(.secondary)
                                TextField("00", text: $goalSecText)
                                    .keyboardType(.numberPad)
                                    .multilineTextAlignment(.trailing)
                                    .frame(maxWidth: 36)
                                Text("s")
                                    .foregroundStyle(.secondary)
                            }
                        }

                        // Kind picker — run only
                        if selectedType == .run {
                            Picker("Kind", selection: $selectedKind) {
                                ForEach(RunKind.allCases) { kind in
                                    Text(kind.displayName).tag(kind)
                                }
                            }
                        }
                    }
                }

                Section("Details (optional)") {
                    HStack {
                        Text("Duration")
                        Spacer()
                        TextField("—", text: $durationText)
                            .keyboardType(.numberPad)
                            .multilineTextAlignment(.trailing)
                            .frame(maxWidth: 80)
                        Text("min")
                            .foregroundStyle(.secondary)
                    }

                    TextField("Note", text: $note, axis: .vertical)
                        .lineLimit(1...3)
                }
            }
            .navigationTitle("Plan a Workout")
            .navigationBarTitleDisplayMode(.inline)
            .alert("Couldn't Save", isPresented: Binding(
                get: { saveError != nil },
                set: { if !$0 { saveError = nil } }
            )) {
                Button("OK", role: .cancel) { saveError = nil }
            } message: {
                Text(saveError ?? "Please try again.")
            }
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button {
                        Task { await save() }
                    } label: {
                        if isSaving {
                            ProgressView()
                        } else {
                            Text("Add")
                        }
                    }
                    .disabled(isSaving)
                }
            }
        }
    }

    // MARK: - Helpers

    private func typeChip(_ type: WorkoutType) -> some View {
        let isSelected = type == selectedType
        return Button {
            selectedType = type
        } label: {
            VStack(spacing: Spacing.xs) {
                Image(systemName: type.symbol)
                    .font(.title3)
                Text(type.displayName)
                    .font(.caption)
                    .lineLimit(1)
            }
            .frame(maxWidth: .infinity)
            .padding(.vertical, Spacing.sm)
            .foregroundStyle(isSelected ? Color.white : .primary)
            .background(
                isSelected ? Color.brand : Color(.secondarySystemBackground),
                in: RoundedRectangle(cornerRadius: CornerRadius.md)
            )
        }
        .buttonStyle(.plain)
        .accessibilityLabel(type.displayName)
        .accessibilityAddTraits(isSelected ? .isSelected : [])
    }

    // MARK: - Save

    private func buildEnduranceTarget() -> EnduranceTarget? {
        guard isEnduranceType else { return nil }

        var distanceMeters: Double?
        if let miles = Double(distanceMilesText), miles > 0 {
            distanceMeters = miles * 1609.344
        }

        var targetPaceSecPerMi: Int?
        var goalTimeSec: Int?

        if paceMode == .pace {
            let mins = Int(paceMinText) ?? 0
            let secs = Int(paceSecText) ?? 0
            let total = mins * 60 + secs
            if total > 0 { targetPaceSecPerMi = total }
        } else {
            let hours = Int(goalHourText) ?? 0
            let mins = Int(goalMinText) ?? 0
            let secs = Int(goalSecText) ?? 0
            let total = hours * 3600 + mins * 60 + secs
            if total > 0 { goalTimeSec = total }
        }

        var kind: String?
        if selectedType == .run {
            kind = selectedKind.rawValue
        }

        // Only return a target if at least one meaningful field was provided.
        // kind-only (with no distance/pace/time) is not worth saving.
        guard distanceMeters != nil || targetPaceSecPerMi != nil || goalTimeSec != nil else {
            return nil
        }

        return EnduranceTarget(
            distanceMeters: distanceMeters,
            targetPaceSecPerMi: targetPaceSecPerMi,
            goalTimeSec: goalTimeSec,
            kind: kind
        )
    }

    private func buildStrengthPlan() -> StrengthPlan? {
        guard selectedType == .strength else { return nil }
        let exercises = exerciseRows.compactMap { row -> PlannedExercise? in
            let name = row.name.trimmingCharacters(in: .whitespaces)
            guard !name.isEmpty else { return nil }
            let reps = row.targetReps > 0 ? row.targetReps : nil
            let weight = row.targetWeightLb > 0 ? row.targetWeightLb : nil
            let uniformSet = PlannedSet(targetReps: reps, targetWeightLb: weight)
            let sets = Array(repeating: uniformSet, count: row.setsCount)
            return PlannedExercise(name: name, sets: sets)
        }
        guard !exercises.isEmpty else { return nil }
        return StrengthPlan(exercises: exercises)
    }

    private func save() async {
        guard let userId = auth.userId else { return }
        isSaving = true

        let enduranceTarget = buildEnduranceTarget()
        let strengthPlan = buildStrengthPlan()
        let plannedTime: String? = hasStartTime ? Self.timeFormatter.string(from: startTime) : nil

        let didSave = await plannedService.add(
            userId: userId,
            type: selectedType,
            date: date,
            estimatedDurationMin: Int(durationText),
            note: note,
            enduranceTarget: enduranceTarget,
            plannedTime: plannedTime,
            strengthPlan: strengthPlan
        )
        isSaving = false
        if didSave {
            dismiss()
        } else {
            // Keep the sheet open so the user's input isn't lost; surface why.
            saveError = plannedService.error ?? "Couldn't save your planned workout. Please try again."
        }
    }
}

// MARK: - Supporting types

/// Mutable row for one planned exercise in the strength builder.
private struct ExerciseRow: Identifiable {
    let id = UUID()
    var name: String = ""
    var setsCount: Int = 3
    var targetReps: Int = 8
    var targetWeightLb: Double = 0
}

/// A form row for editing one ExerciseRow.
private struct ExerciseRowView: View {
    @Binding var row: ExerciseRow

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.sm) {
            TextField("Exercise name", text: $row.name)
                .font(.body)

            HStack(spacing: Spacing.md) {
                // Sets stepper
                HStack(spacing: Spacing.xs) {
                    Text("Sets")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                    Stepper("\(row.setsCount)", value: $row.setsCount, in: 1...10)
                        .fixedSize()
                }

                Spacer()

                // Reps field
                HStack(spacing: 4) {
                    TextField("8", value: $row.targetReps, format: .number)
                        .keyboardType(.numberPad)
                        .multilineTextAlignment(.trailing)
                        .frame(width: 36)
                    Text("reps")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }

                // Weight field
                HStack(spacing: 4) {
                    TextField("0", value: $row.targetWeightLb, format: .number)
                        .keyboardType(.decimalPad)
                        .multilineTextAlignment(.trailing)
                        .frame(width: 48)
                    Text("lb")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
            }
        }
        .padding(.vertical, Spacing.xs)
    }
}

private enum PaceMode {
    case pace
    case goalTime
}

private enum RunKind: String, CaseIterable, Identifiable {
    case easy
    case tempo
    case intervals
    case long
    case race

    var id: String { rawValue }

    var displayName: String {
        switch self {
        case .easy: return "Easy"
        case .tempo: return "Tempo"
        case .intervals: return "Intervals"
        case .long: return "Long"
        case .race: return "Race"
        }
    }
}

#Preview {
    PlanWorkoutSheet()
        .previewEnvironment()
}
