import SwiftUI

struct EditMealSheet: View {
    let meal: Meal
    /// Both edits in one call — a new eaten-at time (`PATCH /meals/{id}`) and/or a
    /// free-text AI edit (`POST /meals/{id}/edit`) — so the caller can apply them
    /// with a single state reconciliation. Either argument may be nil.
    let onApply: (_ consumedAt: Date?, _ prompt: String?) async throws -> Void

    @Environment(\.dismiss) private var dismiss
    @State private var prompt = ""
    @State private var consumedAt: Date
    @State private var isLoading = false
    @State private var error: String?
    @FocusState private var isFocused: Bool

    init(meal: Meal, onApply: @escaping (_ consumedAt: Date?, _ prompt: String?) async throws -> Void) {
        self.meal = meal
        self.onApply = onApply
        _consumedAt = State(initialValue: meal.date)
    }

    /// Minute resolution — the picker can't express anything finer, so ignore
    /// sub-minute drift when deciding whether the time actually changed.
    private var timeChanged: Bool {
        abs(consumedAt.timeIntervalSince(meal.date)) >= 60
    }

    private var trimmedPrompt: String {
        prompt.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private var canSubmit: Bool {
        !isLoading && (timeChanged || !trimmedPrompt.isEmpty)
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: Spacing.lg) {
                    // Current meal summary
                    VStack(spacing: Spacing.sm) {
                        Text(meal.name)
                            .font(.headline)
                            .multilineTextAlignment(.center)

                        HStack(spacing: Spacing.md) {
                            MacroLabel(label: "Cal", value: meal.calories, color: .brand)
                            MacroLabel(label: "P", value: meal.proteinG, color: .protein)
                            MacroLabel(label: "C", value: meal.carbsG, color: .carbs)
                            MacroLabel(label: "F", value: meal.fatG, color: .fat)
                        }
                    }
                    .frame(maxWidth: .infinity)

                    // When it was eaten
                    VStack(alignment: .leading, spacing: Spacing.sm) {
                        Text("When did you eat this?")
                            .font(.subheadline)
                            .fontWeight(.medium)

                        DatePicker(
                            "Eaten",
                            selection: $consumedAt,
                            in: ...Date(),
                            displayedComponents: [.date, .hourAndMinute]
                        )
                        .labelsHidden()
                        .datePickerStyle(.compact)
                        .disabled(isLoading)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(Spacing.sm)
                        .background(.fill.tertiary, in: RoundedRectangle(cornerRadius: CornerRadius.md))
                    }

                    // Edit prompt input
                    VStack(alignment: .leading, spacing: Spacing.sm) {
                        Text("What would you like to change?")
                            .font(.subheadline)
                            .fontWeight(.medium)

                        TextField(
                            "e.g. \"I only ate half\" or \"add a side of broccoli\"",
                            text: $prompt,
                            axis: .vertical
                        )
                        .lineLimit(2...4)
                        .textFieldStyle(.roundedBorder)
                        .focused($isFocused)
                        .disabled(isLoading)
                        .submitLabel(.send)
                        .onSubmit { Task { await submitEdit() } }
                    }

                    if let error {
                        Text(error)
                            .font(.caption)
                            .foregroundStyle(.error)
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }

                    // Submit button — applies whichever of the two edits changed
                    Button {
                        Task { await submitEdit() }
                    } label: {
                        Group {
                            if isLoading {
                                HStack(spacing: Spacing.sm) {
                                    ProgressView()
                                        .tint(.white)
                                    Text("Updating...")
                                }
                            } else {
                                Text("Update Meal")
                            }
                        }
                        .fontWeight(.semibold)
                        .frame(maxWidth: .infinity)
                        .frame(height: 44)
                    }
                    .buttonStyle(.borderedProminent)
                    .tint(.brand)
                    .disabled(!canSubmit)
                }
                .padding(Spacing.lg)
            }
            .scrollDismissesKeyboard(.interactively)
            .navigationTitle("Edit Meal")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                        .disabled(isLoading)
                }
            }
        }
        .presentationDetents([.medium, .large])
        .onAppear { isFocused = true }
        .interactiveDismissDisabled(isLoading)
    }

    private func submitEdit() async {
        guard canSubmit else { return }
        let instruction = trimmedPrompt

        isLoading = true
        error = nil

        do {
            // One round trip through the service: it orders the two mutations and
            // reconciles local state once.
            try await onApply(
                timeChanged ? consumedAt : nil,
                instruction.isEmpty ? nil : instruction
            )
            dismiss()
        } catch {
            print("Edit meal error: \(error)")
            self.error = "Unable to update this meal. Please try again."
        }

        isLoading = false
    }
}

private struct MacroLabel: View {
    let label: String
    let value: Int
    let color: Color

    var body: some View {
        VStack(spacing: 2) {
            Text("\(value)")
                .font(.callout)
                .fontWeight(.bold)
                .foregroundStyle(color)
            Text(label)
                .font(.caption2)
                .foregroundStyle(.secondary)
        }
    }
}

#Preview {
    EditMealSheet(
        meal: PreviewData.meal,
        onApply: { _, _ in try await Task.sleep(for: .seconds(2)) }
    )
}
