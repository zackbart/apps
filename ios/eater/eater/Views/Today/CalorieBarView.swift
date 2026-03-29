import SwiftUI

struct CalorieBarView: View {
    let consumed: Int
    let budget: Int

    @State private var mounted = false

    private var remaining: Int { budget - consumed }
    private var isOver: Bool { budget > 0 && consumed > budget }
    private var isOnTarget: Bool { budget > 0 && abs(remaining) <= 10 }
    private var hasBudget: Bool { budget > 0 }
    private var eatenPct: Double { budget > 0 ? min(Double(consumed) / Double(budget), 1.0) : 0 }

    var body: some View {
        VStack(spacing: Spacing.sm) {
            // Hero number
            if hasBudget {
                VStack(spacing: 2) {
                    Text("\(abs(remaining))")
                        .font(.system(size: 32, weight: .heavy, design: .rounded))
                        .monospacedDigit()
                        .foregroundStyle(isOver ? .error : isOnTarget ? .secondary : .brand)
                        .contentTransition(.numericText())

                    Text(statusLabel)
                        .font(.subheadline)
                        .fontWeight(.semibold)
                        .foregroundStyle(.secondary)
                }
            } else {
                VStack(spacing: 4) {
                    Image(systemName: "fork.knife.circle")
                        .font(.title2)
                        .foregroundStyle(.tertiary)
                    Text("Set up budget")
                        .font(.caption)
                        .fontWeight(.semibold)
                        .foregroundStyle(.tertiary)
                }
            }

            // Stacked bar
            if hasBudget {
                GeometryReader { geo in
                    ZStack(alignment: .leading) {
                        // Track
                        Capsule()
                            .fill(Color.brand.opacity(0.12))

                        // Filled segment
                        if isOver {
                            Capsule()
                                .fill(Color.error)
                                .frame(width: mounted ? geo.size.width : 0)
                        } else {
                            Capsule()
                                .fill(Color.brand)
                                .frame(width: mounted ? geo.size.width * eatenPct : 0)
                        }
                    }
                }
                .frame(height: 12)
                .clipShape(Capsule())
                .animation(.easeOut(duration: 0.7), value: mounted)
            }

            // Labels
            if hasBudget {
                HStack(spacing: Spacing.md) {
                    Text("\(consumed) eaten")
                        .foregroundStyle(.secondary)
                    Text("·")
                        .foregroundStyle(.quaternary)
                    Text("\(budget) budget")
                        .foregroundStyle(.secondary)
                }
                .font(.footnote)
                .fontWeight(.semibold)
                .monospacedDigit()
            }
        }
        .onAppear { mounted = true }
        .accessibilityElement(children: .combine)
        .accessibilityLabel(accessibilityLabel)
    }

    private var statusLabel: String {
        if isOnTarget { return "right on target" }
        if isOver { return "calories over budget" }
        return "calories remaining"
    }

    private var accessibilityLabel: String {
        guard hasBudget else { return "Calorie budget not set up" }
        if isOnTarget { return "On target. \(consumed) of \(budget) calories eaten." }
        if isOver { return "\(abs(remaining)) calories over budget. \(consumed) of \(budget) eaten." }
        return "\(abs(remaining)) calories remaining. \(consumed) of \(budget) eaten."
    }
}

#Preview {
    ScrollView {
        VStack(spacing: 32) {
            CalorieBarView(consumed: 1200, budget: 2000)
            CalorieBarView(consumed: 2400, budget: 2000)
            CalorieBarView(consumed: 1995, budget: 2000)
            CalorieBarView(consumed: 0, budget: 0)
        }
        .padding()
    }
}
