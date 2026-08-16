import SwiftUI

struct CalorieRingView: View {
    let consumed: Int
    let budget: Int

    @ScaledMetric private var ringSize: CGFloat = 180
    @ScaledMetric private var lineWidth: CGFloat = 14

    private var remaining: Int { budget - consumed }
    private var progress: Double { budget > 0 ? min(Double(consumed) / Double(budget), 1.0) : 0 }
    private var overshoot: Double { budget > 0 && consumed > budget ? min(Double(consumed - budget) / Double(budget), 1.0) : 0 }
    private var hasBudget: Bool { budget > 0 }
    private var isOver: Bool { hasBudget && consumed > budget }
    private var isOnTarget: Bool { hasBudget && abs(remaining) <= 10 }

    var body: some View {
        VStack(spacing: 4) {
            ZStack {
                ringTrack
                if hasBudget {
                    progressArc
                    if isOver {
                        overshootArc
                    }
                }
                centerContent
            }
            .frame(width: ringSize, height: ringSize)
            .animation(.smooth, value: consumed)
            .animation(.smooth, value: budget)

            if hasBudget {
                Text("\(consumed) eaten of \(budget) budget")
                    .font(.subheadline)
                    .foregroundStyle(.primary.opacity(0.45))
                    .padding(.top, Spacing.xs)
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityLabel(accessibilityLabel)
    }

    // MARK: - Ring Layers

    private var ringTrack: some View {
        Circle()
            .stroke(
                hasBudget ? Color.primary.opacity(0.15) : Color.primary.opacity(0.2),
                style: StrokeStyle(
                    lineWidth: lineWidth,
                    lineCap: .round,
                    dash: hasBudget ? [] : [6, 6]
                )
            )
    }

    private var progressArc: some View {
        Circle()
            .trim(from: 0, to: progress)
            .stroke(
                Color.brand,
                style: StrokeStyle(lineWidth: lineWidth, lineCap: .round)
            )
            .rotationEffect(.degrees(-90))
    }

    private var overshootArc: some View {
        Circle()
            .trim(from: 0, to: overshoot)
            .stroke(
                Color.red,
                style: StrokeStyle(lineWidth: lineWidth, lineCap: .round)
            )
            .rotationEffect(.degrees(-90))
    }

    // MARK: - Center Content

    @ViewBuilder
    private var centerContent: some View {
        if hasBudget {
            VStack(spacing: 2) {
                Text("\(abs(remaining))")
                    .font(.system(size: 36, weight: .bold, design: .rounded))
                    .foregroundStyle(isOver ? .red : isOnTarget ? .secondary : .primary)
                    .contentTransition(.numericText())

                Text(centerLabel)
                    .font(.subheadline)
                    .fontWeight(.medium)
                    .foregroundStyle(isOver ? .red : .primary.opacity(0.5))
                    .multilineTextAlignment(.center)
                    .lineLimit(2)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .padding(.horizontal, lineWidth * 2)
        } else {
            VStack(spacing: 6) {
                Image(systemName: "fork.knife.circle")
                    .font(.title2)
                    .foregroundStyle(.tertiary)
                Text("Set up budget")
                    .font(.caption)
                    .fontWeight(.medium)
                    .foregroundStyle(.tertiary)
                    .multilineTextAlignment(.center)
            }
            .padding(.horizontal, lineWidth * 2)
        }
    }

    // MARK: - Helpers

    private var centerLabel: String {
        if isOnTarget { return "on target" }
        if isOver { return "over budget" }
        return "remaining"
    }

    private var accessibilityLabel: String {
        guard hasBudget else { return "Calorie budget not set up" }
        if isOnTarget { return "On target. \(consumed) of \(budget) calories eaten." }
        if isOver { return "\(abs(remaining)) calories over budget. \(consumed) of \(budget) eaten." }
        return "\(abs(remaining)) calories remaining. \(consumed) of \(budget) eaten."
    }
}

// MARK: - Preview

#Preview {
    ScrollView {
        VStack(spacing: 32) {
            // State 1: Under budget
            VStack(spacing: 8) {
                Text("Under Budget")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                CalorieRingView(consumed: 1200, budget: 2000)
            }

            // State 2: Over budget
            VStack(spacing: 8) {
                Text("Over Budget")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                CalorieRingView(consumed: 2400, budget: 2000)
            }

            // State 3: On target
            VStack(spacing: 8) {
                Text("On Target")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                CalorieRingView(consumed: 1995, budget: 2000)
            }

            // State 4: No budget
            VStack(spacing: 8) {
                Text("No Budget")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                CalorieRingView(consumed: 0, budget: 0)
            }
        }
        .padding()
    }
}
