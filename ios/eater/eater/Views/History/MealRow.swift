import SwiftUI

struct MealRow: View {
    let meal: Meal
    var onDelete: (() -> Void)?

    @State private var isExpanded = false
    @State private var showDeleteConfirmation = false

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Button {
                UIImpactFeedbackGenerator(style: .light).impactOccurred()
                withAnimation(.snappy) { isExpanded.toggle() }
            } label: {
                VStack(alignment: .leading, spacing: Spacing.sm) {
                    HStack {
                        Text(meal.name)
                            .font(.body)
                            .fontWeight(.medium)
                            .foregroundStyle(.primary)
                            .lineLimit(1)

                        Spacer()

                        HStack(spacing: 2) {
                            Text("\(meal.calories)")
                                .font(.body)
                                .fontWeight(.bold)
                                .foregroundStyle(.brand)
                            Text("kcal")
                                .font(.caption)
                                .foregroundStyle(.primary.opacity(0.35))
                        }

                        Image(systemName: "chevron.right")
                            .font(.caption2)
                            .foregroundStyle(.tertiary)
                            .rotationEffect(.degrees(isExpanded ? 90 : 0))
                    }

                    HStack(spacing: Spacing.sm) {
                        Text(meal.date, format: .dateTime.hour().minute())
                            .font(.caption)
                            .foregroundStyle(.secondary)

                        Spacer()

                        HStack(spacing: Spacing.sm) {
                            macroPill("P", value: meal.proteinG, color: .protein)
                            macroPill("C", value: meal.carbsG, color: .carbs)
                            macroPill("F", value: meal.fatG, color: .fat)
                        }
                    }
                }
                .padding(Spacing.md)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)

            if isExpanded {
                VStack(alignment: .leading, spacing: Spacing.sm) {
                    MacroGrid(
                        calories: meal.calories,
                        protein: meal.proteinG,
                        carbs: meal.carbsG,
                        fat: meal.fatG
                    )

                    if let notes = meal.portionNotes, !notes.isEmpty {
                        VStack(alignment: .leading, spacing: Spacing.xs) {
                            Text("Portion Notes")
                                .font(.caption)
                                .fontWeight(.semibold)
                                .foregroundStyle(.secondary)
                            Text(notes)
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        }
                        .padding(Spacing.sm)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(.fill.tertiary, in: RoundedRectangle(cornerRadius: CornerRadius.sm))
                    }

                    if onDelete != nil {
                        Button(role: .destructive) {
                            showDeleteConfirmation = true
                        } label: {
                            Label("Delete Meal", systemImage: "trash")
                                .font(.caption)
                        }
                        .frame(maxWidth: .infinity, alignment: .trailing)
                    }
                }
                .padding(.horizontal, Spacing.md)
                .padding(.bottom, Spacing.md)
                .transition(.asymmetric(
                    insertion: .opacity.combined(with: .offset(y: -8)),
                    removal: .opacity
                ))
            }
        }
        .contextMenu {
            if onDelete != nil {
                Button(role: .destructive) {
                    showDeleteConfirmation = true
                } label: {
                    Label("Delete", systemImage: "trash")
                }
            }
        }
        .confirmationDialog(
            "Delete \"\(meal.name)\"?",
            isPresented: $showDeleteConfirmation,
            titleVisibility: .visible
        ) {
            Button("Delete", role: .destructive) {
                onDelete?()
            }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("This meal will be permanently removed.")
        }
    }

    // MARK: - Helpers

    private func macroPill(_ label: String, value: Int, color: Color) -> some View {
        HStack(spacing: 3) {
            Circle()
                .fill(color.opacity(0.7))
                .frame(width: 6, height: 6)
            Text("\(label) \(value)g")
                .font(.caption2)
                .fontWeight(.semibold)
                .foregroundStyle(.primary.opacity(0.5))
        }
    }
}

#Preview {
    MealRow(meal: PreviewData.meal) {}
        .padding()
}
