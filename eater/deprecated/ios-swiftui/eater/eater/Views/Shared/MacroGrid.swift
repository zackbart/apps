import SwiftUI

struct MacroGrid: View {
    let calories: Int
    let protein: Int
    let carbs: Int
    let fat: Int
    var proteinGoal: Int?
    var carbsGoal: Int?
    var fatGoal: Int?
    var proteinRatio: Int?
    var carbsRatio: Int?
    var fatRatio: Int?
    var goalMode: MacroGoalMode = .none

    private var hasGoals: Bool {
        goalMode != .none && (proteinGoal != nil || carbsGoal != nil || fatGoal != nil)
    }

    var body: some View {
        if hasGoals {
            VStack(spacing: 8) {
                if let goal = proteinGoal {
                    MacroProgressRow(label: "Protein", value: protein, goal: goal, unit: "g", color: .protein, icon: "fish.fill", ratio: goalMode == .ratios ? proteinRatio : nil, totalCalories: goalMode == .ratios ? calories : nil, kcalPerGram: goalMode == .ratios ? 4 : nil)
                }
                if let goal = carbsGoal {
                    MacroProgressRow(label: "Carbs", value: carbs, goal: goal, unit: "g", color: .carbs, icon: "leaf.fill", ratio: goalMode == .ratios ? carbsRatio : nil, totalCalories: goalMode == .ratios ? calories : nil, kcalPerGram: goalMode == .ratios ? 4 : nil)
                }
                if let goal = fatGoal {
                    MacroProgressRow(label: "Fat", value: fat, goal: goal, unit: "g", color: .fat, icon: "drop.fill", ratio: goalMode == .ratios ? fatRatio : nil, totalCalories: goalMode == .ratios ? calories : nil, kcalPerGram: goalMode == .ratios ? 9 : nil)
                }
            }
        } else {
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
}

private struct MacroProgressRow: View {
    let label: String
    let value: Int
    let goal: Int
    let unit: String
    let color: Color
    let icon: String
    var ratio: Int? = nil
    var totalCalories: Int? = nil
    var kcalPerGram: Int? = nil

    private var isRatioMode: Bool {
        ratio != nil && totalCalories != nil && kcalPerGram != nil
    }

    private var currentRatio: Int {
        guard let totalCalories, let kcalPerGram, totalCalories > 0 else { return 0 }
        return Int(round(Double(value * kcalPerGram) / Double(totalCalories) * 100))
    }

    private var progress: Double {
        if isRatioMode {
            guard let ratio, ratio > 0 else { return 0 }
            return min(Double(currentRatio) / Double(ratio), 1.0)
        }
        guard goal > 0 else { return 0 }
        return min(Double(value) / Double(goal), 1.0)
    }

    private var isOver: Bool {
        isRatioMode ? currentRatio > (ratio ?? 0) : value > goal
    }

    var body: some View {
        VStack(spacing: 4) {
            HStack {
                HStack(spacing: 4) {
                    Image(systemName: icon)
                        .font(.system(size: 10))
                        .foregroundStyle(color.opacity(0.6))
                    Text(label)
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(color)
                }

                Spacer()

                if isRatioMode {
                    HStack(spacing: 2) {
                        Text("\(currentRatio)%")
                            .font(.system(size: 12, weight: .bold))
                            .monospacedDigit()
                            .foregroundStyle(isOver ? Color.error : color)
                        Text("/ \(ratio ?? 0)%")
                            .font(.system(size: 11))
                            .foregroundStyle(.secondary)
                        Text("(\(value)g)")
                            .font(.system(size: 10))
                            .foregroundStyle(.secondary.opacity(0.6))
                    }
                } else {
                    HStack(spacing: 2) {
                        Text("\(value)")
                            .font(.system(size: 12, weight: .bold))
                            .monospacedDigit()
                            .foregroundStyle(isOver ? Color.error : color)
                        Text("/ \(goal)\(unit)")
                            .font(.system(size: 11))
                            .foregroundStyle(.secondary)
                    }
                }
            }

            GeometryReader { geometry in
                ZStack(alignment: .leading) {
                    RoundedRectangle(cornerRadius: 3)
                        .fill(color.opacity(0.12))
                        .frame(height: 6)

                    RoundedRectangle(cornerRadius: 3)
                        .fill(isOver ? Color.error : color)
                        .frame(width: geometry.size.width * progress, height: 6)
                        .animation(.smooth(duration: 0.5), value: progress)
                }
            }
            .frame(height: 6)
        }
        .accessibilityElement(children: .combine)
        .accessibilityLabel("\(label): \(value) of \(goal) \(unit)")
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

#Preview("With Goals") {
    MacroGrid(calories: 520, protein: 42, carbs: 65, fat: 18, proteinGoal: 150, carbsGoal: 200, fatGoal: 70)
        .padding()
}

#Preview("Without Goals") {
    MacroGrid(calories: 520, protein: 42, carbs: 65, fat: 18)
        .padding()
}
