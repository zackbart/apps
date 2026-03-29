import SwiftUI

struct DaySection: View {
    let group: DayGroup
    var onDeleteMeal: ((String) -> Void)?

    var body: some View {
        Section {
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
                    }
                }
            }
            .glassEffect(.regular, in: .rect(cornerRadius: CornerRadius.md))
            .padding(.horizontal)
        } header: {
            daySummaryHeader
        }
    }

    private var daySummaryHeader: some View {
        VStack(alignment: .leading, spacing: Spacing.sm) {
            HStack {
                Text(DayBoundary.displayString(for: group.date))
                    .font(.headline)

                Spacer()

                if let remaining = group.remaining {
                    Text(remaining >= 0 ? "\(remaining) left" : "\(abs(remaining)) over")
                        .font(.caption)
                        .fontWeight(.semibold)
                        .foregroundStyle(remaining >= 0 ? .brand : .error)
                }
            }

            HStack(spacing: Spacing.sm) {
                if let budget = group.budget {
                    Text("\(group.consumedCalories) of \(budget) kcal")
                        .font(.caption)
                        .foregroundStyle(.primary.opacity(0.5))
                } else {
                    Text("\(group.consumedCalories) kcal")
                        .font(.caption)
                        .foregroundStyle(.primary.opacity(0.5))
                }

                Spacer()

                macroPill("P", value: group.totalProtein, color: .protein)
                macroPill("C", value: group.totalCarbs, color: .carbs)
                macroPill("F", value: group.totalFat, color: .fat)
            }
        }
        .padding(.horizontal, Spacing.md)
        .padding(.vertical, Spacing.sm)
        .frame(maxWidth: .infinity)
        .background(.regularMaterial, in: RoundedRectangle(cornerRadius: CornerRadius.sm))
    }

    private func macroPill(_ label: String, value: Int, color: Color) -> some View {
        HStack(spacing: 3) {
            Circle()
                .fill(color.opacity(0.7))
                .frame(width: 6, height: 6)
            Text("\(label) \(value)g")
                .font(.caption)
                .fontWeight(.semibold)
                .foregroundStyle(.primary.opacity(0.5))
        }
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
