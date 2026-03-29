import SwiftUI

struct MealResultSheet: View {
    let meal: Meal
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: Spacing.lg) {
                    // Meal name + confidence
                    VStack(spacing: Spacing.sm) {
                        Text(meal.name)
                            .font(.title2)
                            .fontWeight(.bold)
                            .multilineTextAlignment(.center)

                        HStack(spacing: Spacing.sm) {
                            Text(meal.date, format: .dateTime.hour().minute())
                                .font(.subheadline)
                                .foregroundStyle(.secondary)
                            ConfidenceBadge(confidence: meal.confidence)
                        }
                    }
                    .frame(maxWidth: .infinity)
                    .padding(.top, Spacing.sm)

                    // Macros
                    MacroGrid(
                        calories: meal.calories,
                        protein: meal.proteinG,
                        carbs: meal.carbsG,
                        fat: meal.fatG
                    )

                    // Portion notes
                    if let notes = meal.portionNotes, !notes.isEmpty {
                        VStack(alignment: .leading, spacing: Spacing.sm) {
                            Text("Portion Notes")
                                .font(.subheadline)
                                .fontWeight(.semibold)

                            Text(notes)
                                .font(.body)
                                .foregroundStyle(.secondary)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(Spacing.md)
                        .background(.fill.tertiary, in: RoundedRectangle(cornerRadius: CornerRadius.md))
                    }

                    // Logged confirmation
                    Label("Saved to your log", systemImage: "checkmark.circle.fill")
                        .font(.subheadline)
                        .fontWeight(.medium)
                        .foregroundStyle(.brand)
                        .padding(.top, Spacing.sm)
                }
                .padding(Spacing.lg)
            }
            .navigationTitle("Meal Logged")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }
                        .fontWeight(.semibold)
                }
            }
        }
    }
}

#Preview {
    MealResultSheet(meal: PreviewData.meal)
}
