import SwiftUI

struct DaySection: View {
    let group: DayGroup
    var onDeleteMeal: ((String) -> Void)?

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.sm) {
            // Day header
            VStack(alignment: .leading, spacing: Spacing.sm) {
                Text(DayBoundary.displayString(for: group.date))
                    .font(.headline)

                HStack(spacing: Spacing.xs) {
                    Text("\(group.consumedCalories)")
                        .fontWeight(.semibold)
                        .foregroundStyle(.brand)
                    Text("kcal consumed")
                        .foregroundStyle(.secondary)
                }
                .font(.subheadline)

                HStack(spacing: Spacing.sm) {
                    macroBadge("P \(group.totalProtein)g", color: .protein)
                    macroBadge("C \(group.totalCarbs)g", color: .carbs)
                    macroBadge("F \(group.totalFat)g", color: .fat)
                }
            }
            .padding(.horizontal, Spacing.md)

            // Entries card (hidden when no meals or burns, e.g. budget-only days)
            if !group.entries.isEmpty {
                VStack(spacing: 0) {
                    ForEach(group.entries, id: \.id) { entry in
                        switch entry {
                        case .meal(let meal):
                            MealRow(meal: meal) {
                                if let id = meal.id {
                                    onDeleteMeal?(id)
                                }
                            }
                        case .burn(let burn):
                            BurnRow(burn: burn)
                        }

                        if entry.id != group.entries.last?.id {
                            Divider()
                                .padding(.horizontal, Spacing.md)
                        }
                    }
                }
                .background(.regularMaterial, in: RoundedRectangle(cornerRadius: CornerRadius.md))
                .padding(.horizontal)
            }
        }
    }

    private func macroBadge(_ text: String, color: Color) -> some View {
        Text(text)
            .font(.caption)
            .fontWeight(.semibold)
            .foregroundStyle(color)
            .padding(.horizontal, Spacing.sm)
            .padding(.vertical, Spacing.xs)
            .background(color.opacity(0.12), in: Capsule())
    }
}

#Preview {
    ScrollView {
        DaySection(
            group: DayGroup(
                date: Date(),
                meals: PreviewData.meals,
                burns: PreviewData.burns,
                budget: 1800
            )
        ) { _ in }
    }
}
