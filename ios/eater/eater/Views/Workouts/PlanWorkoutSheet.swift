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

    private let columns = [GridItem(.adaptive(minimum: 84), spacing: Spacing.sm)]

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

    private func save() async {
        guard let userId = auth.userId else { return }
        isSaving = true
        let didSave = await plannedService.add(
            userId: userId,
            type: selectedType,
            date: date,
            estimatedDurationMin: Int(durationText),
            note: note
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

#Preview {
    PlanWorkoutSheet()
        .previewEnvironment()
}
