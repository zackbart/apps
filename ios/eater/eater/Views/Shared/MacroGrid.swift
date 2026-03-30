import SwiftUI

struct MacroGrid: View {
    let calories: Int
    let protein: Int
    let carbs: Int
    let fat: Int

    var body: some View {
        Grid(horizontalSpacing: 8, verticalSpacing: 8) {
            GridRow {
                MacroCell(value: "\(calories)", label: "CAL", color: .brand, icon: "flame.fill")
                MacroCell(value: "\(protein)g", label: "PROTEIN", color: .protein, icon: "fish.fill")
            }
            GridRow {
                MacroCell(value: "\(carbs)g", label: "CARBS", color: .carbs, icon: "leaf.fill")
                MacroCell(value: "\(fat)g", label: "FAT", color: .fat, icon: "drop.fill")
            }
        }
    }
}

private struct MacroCell: View {
    let value: String
    let label: String
    let color: Color
    let icon: String

    var body: some View {
        HStack(spacing: 6) {
            Image(systemName: icon)
                .font(.system(size: 9))
                .foregroundStyle(color.opacity(0.5))

            Text(value)
                .font(.subheadline)
                .fontWeight(.bold)
                .monospacedDigit()
                .foregroundStyle(color)

            Text(label)
                .font(.system(size: 9, weight: .semibold))
                .foregroundStyle(color.opacity(0.5))
                .tracking(0.3)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 10)
        .background(color.opacity(0.08), in: RoundedRectangle(cornerRadius: CornerRadius.md))
        .overlay(
            RoundedRectangle(cornerRadius: CornerRadius.md)
                .strokeBorder(color.opacity(0.08), lineWidth: 1)
        )
        .accessibilityElement(children: .combine)
        .accessibilityLabel("\(label): \(value)")
    }
}

#Preview {
    MacroGrid(calories: 520, protein: 42, carbs: 65, fat: 18)
        .padding()
}
