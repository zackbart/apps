import SwiftUI

struct TodayMealRow: View {
    let meal: Meal
    let onDelete: () -> Void

    @State private var showingDeleteConfirm = false

    var body: some View {
        HStack(spacing: Spacing.sm) {
            VStack(alignment: .leading, spacing: Spacing.xs) {
                Text(meal.name)
                    .font(.callout)
                    .fontWeight(.medium)
                    .foregroundStyle(.primary)
                    .lineLimit(1)

                HStack(spacing: Spacing.sm) {
                    Text(meal.date, format: .dateTime.hour().minute())
                        .font(.caption)
                        .foregroundStyle(.secondary)

                    HStack(spacing: Spacing.sm) {
                        macroPill("P", value: meal.proteinG, color: .protein)
                        macroPill("C", value: meal.carbsG, color: .carbs)
                        macroPill("F", value: meal.fatG, color: .fat)
                    }
                }
            }

            Spacer()

            HStack(spacing: 2) {
                Text("\(meal.calories)")
                    .font(.callout)
                    .fontWeight(.bold)
                    .foregroundStyle(.brand)
                Text("kcal")
                    .font(.caption2)
                    .foregroundStyle(.primary.opacity(0.35))
            }
        }
        .padding(.horizontal, Spacing.md)
        .padding(.vertical, Spacing.sm)
        .background(.regularMaterial, in: RoundedRectangle(cornerRadius: CornerRadius.md))
        .contextMenu {
            Button(role: .destructive) {
                showingDeleteConfirm = true
            } label: {
                Label("Delete", systemImage: "trash")
            }
        }
        .confirmationDialog("Delete \"\(meal.name)\"?", isPresented: $showingDeleteConfirm, titleVisibility: .visible) {
            Button("Delete", role: .destructive) { onDelete() }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("This will permanently remove the meal from your log.")
        }
    }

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
    TodayMealRow(meal: PreviewData.meal, onDelete: {})
        .padding()
}
