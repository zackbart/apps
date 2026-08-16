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
                        .font(.system(size: 44, weight: .heavy, design: .rounded))
                        .monospacedDigit()
                        .foregroundStyle(heroGradient)
                        .contentTransition(.numericText())
                        .shadow(color: heroShadowColor, radius: 12, y: 2)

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

            // Progress bar
            if hasBudget {
                GeometryReader { geo in
                    ZStack(alignment: .leading) {
                        // Track
                        Capsule()
                            .fill(Color.brand.opacity(0.12))

                        // Filled segment with gradient
                        if isOver {
                            Capsule()
                                .fill(
                                    LinearGradient(
                                        colors: [.error.opacity(0.85), .error],
                                        startPoint: .leading,
                                        endPoint: .trailing
                                    )
                                )
                                .frame(width: mounted ? geo.size.width : 0)
                                .shadow(color: .error.opacity(0.3), radius: 6, y: 2)
                        } else {
                            Capsule()
                                .fill(
                                    LinearGradient(
                                        colors: [.brand.opacity(0.7), .brand],
                                        startPoint: .leading,
                                        endPoint: .trailing
                                    )
                                )
                                .frame(width: mounted ? geo.size.width * eatenPct : 0)
                                .shadow(color: .brand.opacity(0.25), radius: 6, y: 2)
                        }
                    }
                }
                .frame(height: 14)
                .clipShape(Capsule())
                .animation(.spring(duration: 0.8, bounce: 0.1), value: mounted)
            }

            // Labels
            if hasBudget {
                HStack(spacing: Spacing.md) {
                    Label("\(consumed) eaten", systemImage: "flame.fill")
                        .foregroundStyle(.secondary)
                    Text("·")
                        .foregroundStyle(.quaternary)
                    Label("\(budget) budget", systemImage: "target")
                        .foregroundStyle(.secondary)
                }
                .font(.footnote)
                .fontWeight(.semibold)
                .monospacedDigit()
                .labelStyle(.titleAndIcon)
            }
        }
        .onAppear { mounted = true }
        .accessibilityElement(children: .combine)
        .accessibilityLabel(accessibilityLabel)
    }

    private var heroGradient: some ShapeStyle {
        if isOver {
            return AnyShapeStyle(.error)
        } else if isOnTarget {
            return AnyShapeStyle(.secondary)
        } else {
            return AnyShapeStyle(
                LinearGradient(
                    colors: [.brand, .brand.opacity(0.7)],
                    startPoint: .top,
                    endPoint: .bottom
                )
            )
        }
    }

    private var heroShadowColor: Color {
        if isOver { return .error.opacity(0.15) }
        if isOnTarget { return .clear }
        return .brand.opacity(0.12)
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
