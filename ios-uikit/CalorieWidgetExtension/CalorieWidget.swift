import WidgetKit
import SwiftUI

// MARK: - Design Constants

private enum W {
    static let brand = Color(red: 0.18, green: 0.42, blue: 0.25)
    static let success = Color(red: 0.23, green: 0.54, blue: 0.36)
    static let destructive = Color(red: 0.78, green: 0.35, blue: 0.23)
    static let protein = Color(red: 0.75, green: 0.44, blue: 0.28)
    static let carbs = Color(red: 0.29, green: 0.54, blue: 0.42)
    static let fat = Color(red: 0.72, green: 0.60, blue: 0.25)
}

// MARK: - Timeline Provider

struct CalorieTimelineProvider: TimelineProvider {
    func placeholder(in context: Context) -> CalorieEntry {
        .placeholder
    }

    func getSnapshot(in context: Context, completion: @escaping (CalorieEntry) -> Void) {
        completion(CalorieEntry.from(CalorieWidgetData.load()))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<CalorieEntry>) -> Void) {
        let entry = CalorieEntry.from(CalorieWidgetData.load())

        let now = Date()
        let thirtyMinutes = Calendar.current.date(byAdding: .minute, value: 30, to: now) ?? now
        let tomorrow = Calendar.current.startOfDay(for: Calendar.current.date(byAdding: .day, value: 1, to: now) ?? now)
        let nextUpdate = min(thirtyMinutes, tomorrow)

        completion(Timeline(entries: [entry], policy: .after(nextUpdate)))
    }
}

// MARK: - Timeline Entry

struct CalorieEntry: TimelineEntry {
    let date: Date
    let consumed: Int
    let budget: Int?
    let proteinG: Int
    let carbsG: Int
    let fatG: Int
    let goalMode: String
    let proteinGoalG: Int?
    let carbsGoalG: Int?
    let fatGoalG: Int?
    let proteinRatio: Int?
    let carbsRatio: Int?
    let fatRatio: Int?

    var remaining: Int { (budget ?? consumed) - consumed }
    var progress: Double {
        guard let budget, budget > 0 else { return 0 }
        return min(Double(consumed) / Double(budget), 1.0)
    }
    var isOver: Bool { budget.map { consumed > $0 } ?? false }
    var isOnTarget: Bool { budget != nil && abs(remaining) <= 10 }
    var hasBudget: Bool { budget.map { $0 > 0 } ?? false }
    var hasGoals: Bool {
        [effectiveProteinGoal, effectiveCarbsGoal, effectiveFatGoal].contains { ($0 ?? 0) > 0 }
    }

    /// Effective gram goals — works for both grams and ratios mode
    var effectiveProteinGoal: Int? {
        switch goalMode {
        case "grams": return proteinGoalG
        case "ratios":
            guard let r = proteinRatio, let budget, budget > 0 else { return nil }
            return Int(round(Double(budget) * Double(r) / 100.0 / 4.0))
        default: return nil
        }
    }

    var effectiveCarbsGoal: Int? {
        switch goalMode {
        case "grams": return carbsGoalG
        case "ratios":
            guard let r = carbsRatio, let budget, budget > 0 else { return nil }
            return Int(round(Double(budget) * Double(r) / 100.0 / 4.0))
        default: return nil
        }
    }

    var effectiveFatGoal: Int? {
        switch goalMode {
        case "grams": return fatGoalG
        case "ratios":
            guard let r = fatRatio, let budget, budget > 0 else { return nil }
            return Int(round(Double(budget) * Double(r) / 100.0 / 9.0))
        default: return nil
        }
    }

    static let placeholder = CalorieEntry(
        date: Date(), consumed: 1200, budget: 2000,
        proteinG: 45, carbsG: 120, fatG: 35,
        goalMode: "grams",
        proteinGoalG: 150, carbsGoalG: 200, fatGoalG: 70,
        proteinRatio: nil, carbsRatio: nil, fatRatio: nil
    )

    static func from(_ data: CalorieWidgetData) -> CalorieEntry {
        CalorieEntry(
            date: Date(),
            consumed: data.consumed, budget: data.budget,
            proteinG: data.proteinG, carbsG: data.carbsG, fatG: data.fatG,
            goalMode: data.goalMode,
            proteinGoalG: data.proteinGoalG, carbsGoalG: data.carbsGoalG, fatGoalG: data.fatGoalG,
            proteinRatio: data.proteinRatio, carbsRatio: data.carbsRatio, fatRatio: data.fatRatio
        )
    }
}

// MARK: - Widget Definition

struct CalorieWidget: Widget {
    let kind = "CalorieWidget"

    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: CalorieTimelineProvider()) { entry in
            CalorieWidgetEntryView(entry: entry)
                .containerBackground(.fill.tertiary, for: .widget)
        }
        .configurationDisplayName("Eater")
        .description("Track calories and macros at a glance.")
        .supportedFamilies([
            .systemSmall,
            .systemMedium,
            .accessoryCircular,
            .accessoryRectangular,
            .accessoryInline,
        ])
    }
}

// MARK: - Entry View Router

struct CalorieWidgetEntryView: View {
    @Environment(\.widgetFamily) var family
    let entry: CalorieEntry

    var body: some View {
        switch family {
        case .systemSmall:
            SmallWidgetView(entry: entry)
        case .systemMedium:
            MediumWidgetView(entry: entry)
        case .accessoryCircular:
            CircularLockScreenView(entry: entry)
        case .accessoryRectangular:
            RectangularLockScreenView(entry: entry)
        case .accessoryInline:
            InlineLockScreenView(entry: entry)
        default:
            SmallWidgetView(entry: entry)
        }
    }
}

// MARK: - Shared: Calorie Ring

private struct CalorieRing: View {
    let entry: CalorieEntry
    let size: CGFloat
    let lineWidth: CGFloat

    private var ringColor: Color {
        if entry.isOver { return W.destructive }
        if entry.isOnTarget { return W.success }
        return W.brand
    }

    var body: some View {
        ZStack {
            Circle()
                .stroke(Color.primary.opacity(0.08), lineWidth: lineWidth)

            if entry.hasBudget {
                Circle()
                    .trim(from: 0, to: entry.progress)
                    .stroke(ringColor, style: StrokeStyle(lineWidth: lineWidth, lineCap: .round))
                    .rotationEffect(.degrees(-90))
            }

            VStack(spacing: 0) {
                Text("\(entry.hasBudget ? abs(entry.remaining) : entry.consumed)")
                    .font(.system(size: size * 0.22, weight: .bold, design: .rounded))
                    .monospacedDigit()
                    .foregroundStyle(entry.isOver ? W.destructive : .primary)
                    .minimumScaleFactor(0.5)
                    .lineLimit(1)

                Text(statusLabel)
                    .font(.system(size: size * 0.085, weight: .semibold, design: .rounded))
                    .foregroundStyle(.secondary)
            }
        }
        .frame(width: size, height: size)
    }

    private var statusLabel: String {
        if !entry.hasBudget { return "cal" }
        if entry.isOnTarget { return "on target" }
        if entry.isOver { return "over" }
        return "left"
    }
}

// MARK: - Shared: Mini Macro Bar

private struct MiniMacroBar: View {
    let label: String
    let value: Int
    let goal: Int
    let color: Color

    private var pct: Double {
        goal > 0 ? min(Double(value) / Double(goal), 1.0) : 0
    }

    private var isOver: Bool { value > goal && goal > 0 }

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack(spacing: 0) {
                Text(label)
                    .font(.system(size: 9, weight: .bold, design: .rounded))
                    .foregroundStyle(color)
                Spacer(minLength: 2)
                Text("\(value)")
                    .font(.system(size: 9, weight: .bold, design: .rounded))
                    .monospacedDigit()
                    .foregroundStyle(isOver ? W.destructive : color)
                Text("/\(goal)g")
                    .font(.system(size: 8, weight: .medium, design: .rounded))
                    .foregroundStyle(.secondary)
            }

            GeometryReader { geo in
                ZStack(alignment: .leading) {
                    Capsule()
                        .fill(color.opacity(0.15))

                    Capsule()
                        .fill(isOver ? W.destructive : color)
                        .frame(width: max(geo.size.width * pct, 2))
                }
            }
            .frame(height: 4)
        }
    }
}

// MARK: - Shared: Macro Dots (for small widget)

private struct MacroDots: View {
    let entry: CalorieEntry

    var body: some View {
        HStack(spacing: 6) {
            if let goal = entry.effectiveProteinGoal, goal > 0 {
                MacroDot(value: entry.proteinG, goal: goal, color: W.protein)
            }
            if let goal = entry.effectiveCarbsGoal, goal > 0 {
                MacroDot(value: entry.carbsG, goal: goal, color: W.carbs)
            }
            if let goal = entry.effectiveFatGoal, goal > 0 {
                MacroDot(value: entry.fatG, goal: goal, color: W.fat)
            }
        }
    }
}

private struct MacroDot: View {
    let value: Int
    let goal: Int
    let color: Color

    private var pct: Double {
        goal > 0 ? min(Double(value) / Double(goal), 1.0) : 0
    }

    private var isOver: Bool { value > goal }

    var body: some View {
        ZStack {
            Circle()
                .stroke(color.opacity(0.2), lineWidth: 2.5)
                .frame(width: 14, height: 14)

            Circle()
                .trim(from: 0, to: pct)
                .stroke(isOver ? W.destructive : color, style: StrokeStyle(lineWidth: 2.5, lineCap: .round))
                .rotationEffect(.degrees(-90))
                .frame(width: 14, height: 14)
        }
    }
}

// MARK: - Shared: Macro Pills (no goals, small widget)

private struct MacroPills: View {
    let entry: CalorieEntry

    var body: some View {
        HStack(spacing: 6) {
            MacroPill(value: entry.proteinG, label: "P", color: W.protein)
            MacroPill(value: entry.carbsG, label: "C", color: W.carbs)
            MacroPill(value: entry.fatG, label: "F", color: W.fat)
        }
    }
}

private struct MacroPill: View {
    let value: Int
    let label: String
    let color: Color

    var body: some View {
        HStack(spacing: 1) {
            Text(label)
                .font(.system(size: 8, weight: .bold, design: .rounded))
                .foregroundStyle(color.opacity(0.6))
            Text("\(value)")
                .font(.system(size: 9, weight: .bold, design: .rounded))
                .monospacedDigit()
                .foregroundStyle(color)
        }
    }
}

// MARK: - Home Screen: Small Widget

struct SmallWidgetView: View {
    let entry: CalorieEntry

    var body: some View {
        VStack(spacing: 4) {
            CalorieRing(entry: entry, size: 90, lineWidth: 8)

            if entry.hasGoals {
                MacroDots(entry: entry)
            } else if entry.proteinG > 0 || entry.carbsG > 0 || entry.fatG > 0 {
                MacroPills(entry: entry)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

// MARK: - Home Screen: Medium Widget

struct MediumWidgetView: View {
    let entry: CalorieEntry

    var body: some View {
        HStack(spacing: 14) {
            // Left: Calorie ring
            CalorieRing(entry: entry, size: 100, lineWidth: 9)

            // Right: Details
            VStack(alignment: .leading, spacing: 0) {
                // Calorie bar
                if let budget = entry.budget, budget > 0 {
                    HStack(spacing: 4) {
                        Text("\(entry.consumed)")
                            .font(.system(size: 12, weight: .bold, design: .rounded))
                            .monospacedDigit()
                        Text("/")
                            .font(.system(size: 10, design: .rounded))
                            .foregroundStyle(.secondary)
                        Text("\(budget)")
                            .font(.system(size: 12, weight: .semibold, design: .rounded))
                            .monospacedDigit()
                            .foregroundStyle(.secondary)
                        Text("kcal")
                            .font(.system(size: 10, weight: .medium, design: .rounded))
                            .foregroundStyle(.tertiary)
                    }
                    .padding(.bottom, 6)

                    GeometryReader { geo in
                        ZStack(alignment: .leading) {
                            Capsule()
                                .fill(Color.primary.opacity(0.08))

                            Capsule()
                                .fill(entry.isOver ? W.destructive : W.brand)
                                .frame(width: max(geo.size.width * entry.progress, 3))
                        }
                    }
                    .frame(height: 5)
                    .padding(.bottom, 8)
                } else {
                    HStack(spacing: 4) {
                        Text("\(entry.consumed)")
                            .font(.system(size: 14, weight: .bold, design: .rounded))
                            .monospacedDigit()
                        Text("kcal eaten")
                            .font(.system(size: 11, weight: .medium, design: .rounded))
                            .foregroundStyle(.secondary)
                    }
                    .padding(.bottom, 10)
                }

                // Macro bars or pills
                if entry.hasGoals {
                    VStack(spacing: 5) {
                        if let goal = entry.effectiveProteinGoal, goal > 0 {
                            MiniMacroBar(label: "Protein", value: entry.proteinG, goal: goal, color: W.protein)
                        }
                        if let goal = entry.effectiveCarbsGoal, goal > 0 {
                            MiniMacroBar(label: "Carbs", value: entry.carbsG, goal: goal, color: W.carbs)
                        }
                        if let goal = entry.effectiveFatGoal, goal > 0 {
                            MiniMacroBar(label: "Fat", value: entry.fatG, goal: goal, color: W.fat)
                        }
                    }
                } else if entry.proteinG > 0 || entry.carbsG > 0 || entry.fatG > 0 {
                    HStack(spacing: 10) {
                        MacroStat(label: "P", value: entry.proteinG, color: W.protein)
                        MacroStat(label: "C", value: entry.carbsG, color: W.carbs)
                        MacroStat(label: "F", value: entry.fatG, color: W.fat)
                    }
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

private struct MacroStat: View {
    let label: String
    let value: Int
    let color: Color

    var body: some View {
        VStack(spacing: 1) {
            Text("\(value)g")
                .font(.system(size: 13, weight: .bold, design: .rounded))
                .monospacedDigit()
                .foregroundStyle(color)
            Text(label)
                .font(.system(size: 9, weight: .semibold, design: .rounded))
                .foregroundStyle(color.opacity(0.5))
        }
    }
}

// MARK: - Lock Screen: Circular

struct CircularLockScreenView: View {
    let entry: CalorieEntry

    var body: some View {
        if entry.hasBudget {
            Gauge(value: entry.progress) {
                Image(systemName: "fork.knife")
            } currentValueLabel: {
                Text("\(abs(entry.remaining))")
                    .font(.system(size: 14, weight: .bold, design: .rounded))
                    .monospacedDigit()
                    .minimumScaleFactor(0.5)
            }
            .gaugeStyle(.accessoryCircular)
            .tint(entry.isOver ? W.destructive : W.success)
        } else {
            Gauge(value: 0) {
                Image(systemName: "fork.knife")
            } currentValueLabel: {
                Text("\(entry.consumed)")
                    .font(.system(size: 14, weight: .bold, design: .rounded))
                    .monospacedDigit()
                    .minimumScaleFactor(0.5)
            }
            .gaugeStyle(.accessoryCircular)
        }
    }
}

// MARK: - Lock Screen: Rectangular

struct RectangularLockScreenView: View {
    let entry: CalorieEntry

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack(spacing: 4) {
                Image(systemName: "fork.knife")
                    .font(.system(size: 11, weight: .semibold))
                Text("Eater")
                    .font(.system(size: 13, weight: .semibold, design: .rounded))
            }

            if entry.hasBudget {
                Text("\(abs(entry.remaining)) \(entry.isOver ? "over" : "left")")
                    .font(.system(size: 16, weight: .bold, design: .rounded))
                    .monospacedDigit()
                    .minimumScaleFactor(0.7)

                Gauge(value: entry.progress) {
                    EmptyView()
                }
                .gaugeStyle(.accessoryLinear)
                .tint(entry.isOver ? W.destructive : W.success)
            } else {
                Text("\(entry.consumed) eaten")
                    .font(.system(size: 16, weight: .bold, design: .rounded))
                    .monospacedDigit()
                    .minimumScaleFactor(0.7)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

// MARK: - Lock Screen: Inline

struct InlineLockScreenView: View {
    let entry: CalorieEntry

    var body: some View {
        if let budget = entry.budget, budget > 0 {
            Text("\(entry.consumed) / \(budget) cal")
        } else {
            Text("\(entry.consumed) cal eaten")
        }
    }
}

// MARK: - Previews

#Preview("Small - With Goals", as: .systemSmall) {
    CalorieWidget()
} timeline: {
    CalorieEntry(date: Date(), consumed: 1200, budget: 2000, proteinG: 45, carbsG: 120, fatG: 35, goalMode: "grams", proteinGoalG: 150, carbsGoalG: 200, fatGoalG: 70, proteinRatio: nil, carbsRatio: nil, fatRatio: nil)
}

#Preview("Small - No Goals", as: .systemSmall) {
    CalorieWidget()
} timeline: {
    CalorieEntry(date: Date(), consumed: 1200, budget: 2000, proteinG: 45, carbsG: 120, fatG: 35, goalMode: "none", proteinGoalG: nil, carbsGoalG: nil, fatGoalG: nil, proteinRatio: nil, carbsRatio: nil, fatRatio: nil)
}

#Preview("Small - Over", as: .systemSmall) {
    CalorieWidget()
} timeline: {
    CalorieEntry(date: Date(), consumed: 2200, budget: 2000, proteinG: 85, carbsG: 220, fatG: 75, goalMode: "grams", proteinGoalG: 150, carbsGoalG: 200, fatGoalG: 70, proteinRatio: nil, carbsRatio: nil, fatRatio: nil)
}

#Preview("Medium - With Goals", as: .systemMedium) {
    CalorieWidget()
} timeline: {
    CalorieEntry(date: Date(), consumed: 1200, budget: 2000, proteinG: 45, carbsG: 120, fatG: 35, goalMode: "grams", proteinGoalG: 150, carbsGoalG: 200, fatGoalG: 70, proteinRatio: nil, carbsRatio: nil, fatRatio: nil)
}

#Preview("Medium - Ratios", as: .systemMedium) {
    CalorieWidget()
} timeline: {
    CalorieEntry(date: Date(), consumed: 1200, budget: 2000, proteinG: 45, carbsG: 120, fatG: 35, goalMode: "ratios", proteinGoalG: nil, carbsGoalG: nil, fatGoalG: nil, proteinRatio: 30, carbsRatio: 40, fatRatio: 30)
}

#Preview("Medium - No Goals", as: .systemMedium) {
    CalorieWidget()
} timeline: {
    CalorieEntry(date: Date(), consumed: 1200, budget: 2000, proteinG: 45, carbsG: 120, fatG: 35, goalMode: "none", proteinGoalG: nil, carbsGoalG: nil, fatGoalG: nil, proteinRatio: nil, carbsRatio: nil, fatRatio: nil)
}

#Preview("Circular", as: .accessoryCircular) {
    CalorieWidget()
} timeline: {
    CalorieEntry(date: Date(), consumed: 1200, budget: 2000, proteinG: 45, carbsG: 120, fatG: 35, goalMode: "none", proteinGoalG: nil, carbsGoalG: nil, fatGoalG: nil, proteinRatio: nil, carbsRatio: nil, fatRatio: nil)
}

#Preview("Rectangular", as: .accessoryRectangular) {
    CalorieWidget()
} timeline: {
    CalorieEntry(date: Date(), consumed: 1200, budget: 2000, proteinG: 45, carbsG: 120, fatG: 35, goalMode: "none", proteinGoalG: nil, carbsGoalG: nil, fatGoalG: nil, proteinRatio: nil, carbsRatio: nil, fatRatio: nil)
}

#Preview("Inline", as: .accessoryInline) {
    CalorieWidget()
} timeline: {
    CalorieEntry(date: Date(), consumed: 1200, budget: 2000, proteinG: 45, carbsG: 120, fatG: 35, goalMode: "none", proteinGoalG: nil, carbsGoalG: nil, fatGoalG: nil, proteinRatio: nil, carbsRatio: nil, fatRatio: nil)
}
