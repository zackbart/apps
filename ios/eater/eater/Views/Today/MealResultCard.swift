import SwiftUI

struct MealResultCard: View {
    let meal: Meal

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                VStack(alignment: .leading, spacing: 4) {
                    Text(meal.name)
                        .font(.title3)
                        .fontWeight(.semibold)

                    HStack(spacing: 8) {
                        Text(meal.date, format: .dateTime.hour().minute())
                            .font(.caption)
                            .foregroundStyle(.secondary)
                        ConfidenceBadge(confidence: meal.confidence)
                    }
                }
                Spacer()
            }

            MacroGrid(
                calories: meal.calories,
                protein: meal.proteinG,
                carbs: meal.carbsG,
                fat: meal.fatG
            )

            if let notes = meal.portionNotes, !notes.isEmpty {
                VStack(alignment: .leading, spacing: 4) {
                    Text("PORTION NOTES")
                        .font(.caption2)
                        .fontWeight(.semibold)
                        .foregroundStyle(.secondary)
                    Text(notes)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
                .padding(10)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(.quaternary.opacity(0.5), in: RoundedRectangle(cornerRadius: 8))
            }
        }
        .padding()
        .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 16))
    }
}
