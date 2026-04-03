import SwiftUI

struct EditMealSheet: View {
    let meal: Meal
    let onEdit: (String) async throws -> Void

    @Environment(\.dismiss) private var dismiss
    @State private var prompt = ""
    @State private var isLoading = false
    @State private var error: String?
    @FocusState private var isFocused: Bool

    var body: some View {
        NavigationStack {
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
                        .foregroundStyle(.red)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }

                // Submit button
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
                .disabled(prompt.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || isLoading)

                Spacer()
            }
            .padding(Spacing.lg)
            .navigationTitle("Edit Meal")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                        .disabled(isLoading)
                }
            }
        }
        .presentationDetents([.medium])
        .onAppear { isFocused = true }
        .interactiveDismissDisabled(isLoading)
    }

    private func submitEdit() async {
        let trimmed = prompt.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }

        isLoading = true
        error = nil

        do {
            try await onEdit(trimmed)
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
    EditMealSheet(meal: PreviewData.meal) { prompt in
        try await Task.sleep(for: .seconds(2))
    }
}
