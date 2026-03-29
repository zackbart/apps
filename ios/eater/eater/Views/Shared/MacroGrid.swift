import SwiftUI

struct MacroGrid: View {
    let calories: Int
    let protein: Int
    let carbs: Int
    let fat: Int

    var body: some View {
        Grid(horizontalSpacing: 8, verticalSpacing: 8) {
            GridRow {
                MacroCell(value: "\(calories)", label: "Calories", color: .brand)
                MacroCell(value: "\(protein)g", label: "Protein", color: .protein)
            }
            GridRow {
                MacroCell(value: "\(carbs)g", label: "Carbs", color: .carbs)
                MacroCell(value: "\(fat)g", label: "Fat", color: .fat)
            }
        }
    }
}

private struct MacroCell: View {
    let value: String
    let label: String
    let color: Color

    var body: some View {
        VStack(spacing: 4) {
            Text(value)
                .font(.title2)
                .fontWeight(.bold)
                .monospacedDigit()
                .foregroundStyle(color)
            Text(label)
                .font(.caption)
                .fontWeight(.semibold)
                .foregroundStyle(color.opacity(0.7))
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 12)
        .background(color.opacity(0.1), in: RoundedRectangle(cornerRadius: CornerRadius.lg))
        .accessibilityElement(children: .combine)
        .accessibilityLabel("\(label): \(value)")
    }
}

#Preview {
    MacroGrid(calories: 520, protein: 42, carbs: 65, fat: 18)
        .padding()
}
