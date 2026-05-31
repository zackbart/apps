import SwiftUI

struct DaySection: View {
    let group: DayGroup
    /// When true, omit the day-label header text (e.g. today's card, where a
    /// "TODAY" eyebrow already labels the section). The calorie/macro readout stays.
    var hideDayLabel: Bool = false
    var onEditMeal: ((String, String) async throws -> Void)?
    var onDeleteMeal: ((String) -> Void)?
    var onLogAgainMeal: ((String) -> Void)?

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.sm) {
            // Day header
            VStack(alignment: .leading, spacing: Spacing.xs) {
                HStack {
                    if !hideDayLabel {
                        Text(DayBoundary.displayString(for: group.date))
                            .font(.headline)
                    }
                    Spacer()
                    if let budget = group.budget, budget > 0 {
                        HStack(spacing: 2) {
                            Text("\(group.consumedCalories)")
                                .fontWeight(.bold)
                                .foregroundStyle(group.consumedCalories > budget ? .red : .brand)
                            Text("/")
                                .foregroundStyle(.secondary)
                            Text("\(budget)")
                                .fontWeight(.bold)
                            Text("kcal")
                                .foregroundStyle(.secondary)
                        }
                        .font(.caption)
                    } else {
                        HStack(spacing: 2) {
                            Text("\(group.consumedCalories)")
                                .fontWeight(.bold)
                                .foregroundStyle(.brand)
                            Text("kcal")
                                .foregroundStyle(.secondary)
                        }
                        .font(.caption)
                    }
                }

                HStack(spacing: Spacing.sm) {
                    macroBadge("P \(group.totalProtein)g", color: .protein)
                    macroBadge("C \(group.totalCarbs)g", color: .carbs)
                    macroBadge("F \(group.totalFat)g", color: .fat)

                    if let budget = group.budget, budget > 0 {
                        Spacer()
                        let pct = min(Double(group.consumedCalories) / Double(budget), 1.0)
                        let isOver = group.consumedCalories > budget
                        Capsule()
                            .fill(isOver ? Color.red : Color.brand)
                            .frame(width: 96 * pct, height: 6)
                            .frame(width: 96, height: 6, alignment: .leading)
                            .background(
                                Capsule()
                                    .fill(Color(.systemGray5))
                            )
                    }
                }
            }
            .padding(.horizontal, Spacing.md)

            // Entries card (hidden when no meals, e.g. budget-only days)
            if !group.entries.isEmpty {
                VStack(spacing: 0) {
                    ForEach(group.entries, id: \.id) { entry in
                        switch entry {
                        case .meal(let meal):
                            MealRow(meal: meal, onEdit: { prompt in
                                if let id = meal.id {
                                    try await onEditMeal?(id, prompt)
                                }
                            }, onDelete: {
                                if let id = meal.id {
                                    onDeleteMeal?(id)
                                }
                            }, onLogAgain: {
                                if let id = meal.id {
                                    onLogAgainMeal?(id)
                                }
                            })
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
                budget: 1800
            )
            , onDeleteMeal: { _ in }
        )
    }
}
