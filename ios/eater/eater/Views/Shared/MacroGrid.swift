import SwiftUI

struct MacroGrid: View {
    let calories: Int
    let protein: Int
    let carbs: Int
    let fat: Int

    var body: some View {
        GlassEffectContainer(spacing: 8) {
            Grid(horizontalSpacing: 8, verticalSpacing: 8) {
                GridRow {
                    MacroCell(value: "\(calories)", unit: "kcal", label: "Calories", highlighted: true)
                    MacroCell(value: "\(protein)g", unit: nil, label: "Protein")
                }
                GridRow {
                    MacroCell(value: "\(carbs)g", unit: nil, label: "Carbs")
                    MacroCell(value: "\(fat)g", unit: nil, label: "Fat")
                }
            }
        }
    }
}

private struct MacroCell: View {
    let value: String
    let unit: String?
    let label: String
    var highlighted: Bool = false

    var body: some View {
        VStack(spacing: 4) {
            Text(value)
                .font(.title2)
                .fontWeight(.bold)
                .foregroundStyle(highlighted ? Color.brand : .primary)
            Text(label)
                .font(.caption)
                .foregroundStyle(.secondary)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 12)
        .glassEffect(.regular, in: .rect(cornerRadius: 10))
        .accessibilityElement(children: .combine)
        .accessibilityLabel("\(label): \(value)")
    }
}

#Preview {
    MacroGrid(calories: 520, protein: 42, carbs: 65, fat: 18)
        .padding()
}
