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
                            if let mealType = meal.mealType {
                                Text(mealType.capitalized)
                                    .font(.caption)
                                    .fontWeight(.medium)
                                    .padding(.horizontal, Spacing.sm)
                                    .padding(.vertical, 2)
                                    .background(.fill.quaternary, in: Capsule())
                                    .foregroundStyle(.secondary)
                            }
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

                    // Item breakdown
                    if let items = meal.items, !items.isEmpty {
                        ItemBreakdownView(items: items)
                    }

                    // Portion notes (backward compat for old meals)
                    if meal.items == nil || meal.items?.isEmpty == true,
                       let notes = meal.portionNotes, !notes.isEmpty {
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
        .presentationDetents([.medium, .large])
    }
}

#Preview {
    MealResultSheet(meal: PreviewData.meal)
}
