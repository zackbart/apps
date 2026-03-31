import WidgetKit
import SwiftUI

// MARK: - Timeline Provider

struct CalorieTimelineProvider: TimelineProvider {
    func placeholder(in context: Context) -> CalorieEntry {
        CalorieEntry(date: Date(), consumed: 1200, budget: 2000)
    }

    func getSnapshot(in context: Context, completion: @escaping (CalorieEntry) -> Void) {
        let data = CalorieWidgetData.load()
        completion(CalorieEntry(date: Date(), consumed: data.consumed, budget: data.budget))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<CalorieEntry>) -> Void) {
        let data = CalorieWidgetData.load()
        let entry = CalorieEntry(date: Date(), consumed: data.consumed, budget: data.budget)
        // Refresh every 30 minutes as a fallback; the app also triggers reloads
        let nextUpdate = Calendar.current.date(byAdding: .minute, value: 30, to: Date()) ?? Date()
        completion(Timeline(entries: [entry], policy: .after(nextUpdate)))
    }
}

// MARK: - Timeline Entry

struct CalorieEntry: TimelineEntry {
    let date: Date
    let consumed: Int
    let budget: Int

    var remaining: Int { budget - consumed }
    var progress: Double { budget > 0 ? min(Double(consumed) / Double(budget), 1.0) : 0 }
    var isOver: Bool { budget > 0 && consumed > budget }
    var isOnTarget: Bool { budget > 0 && abs(remaining) <= 10 }
    var hasBudget: Bool { budget > 0 }
}

// MARK: - Widget Definition

struct CalorieWidget: Widget {
    let kind = "CalorieWidget"

    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: CalorieTimelineProvider()) { entry in
            CalorieWidgetEntryView(entry: entry)
                .containerBackground(.fill.tertiary, for: .widget)
        }
        .configurationDisplayName("Calorie Budget")
        .description("Track calories eaten vs your daily budget.")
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
            SmallCalorieView(entry: entry)
        case .systemMedium:
            MediumCalorieView(entry: entry)
        case .accessoryCircular:
            CircularLockScreenView(entry: entry)
        case .accessoryRectangular:
            RectangularLockScreenView(entry: entry)
        case .accessoryInline:
            InlineLockScreenView(entry: entry)
        default:
            SmallCalorieView(entry: entry)
        }
    }
}

// MARK: - Home Screen: Small Widget

struct SmallCalorieView: View {
    let entry: CalorieEntry

    private var ringColor: Color {
        if entry.isOver { return Color(red: 0.78, green: 0.35, blue: 0.23) }
        if entry.isOnTarget { return Color(red: 0.23, green: 0.54, blue: 0.36) }
        return Color(red: 0.18, green: 0.42, blue: 0.25)
    }

    var body: some View {
        VStack(spacing: 6) {
            ZStack {
                // Track
                Circle()
                    .stroke(Color.primary.opacity(0.12), lineWidth: 10)

                // Progress arc
                if entry.hasBudget {
                    Circle()
                        .trim(from: 0, to: entry.progress)
                        .stroke(ringColor, style: StrokeStyle(lineWidth: 10, lineCap: .round))
                        .rotationEffect(.degrees(-90))

                    // Overshoot arc
                    if entry.isOver {
                        let overshoot = min(Double(entry.consumed - entry.budget) / Double(entry.budget), 1.0)
                        Circle()
                            .trim(from: 0, to: overshoot)
                            .stroke(
                                Color(red: 0.78, green: 0.35, blue: 0.23),
                                style: StrokeStyle(lineWidth: 10, lineCap: .round)
                            )
                            .rotationEffect(.degrees(-90))
                    }
                }

                // Center number
                VStack(spacing: 0) {
                    if entry.hasBudget {
                        Text("\(abs(entry.remaining))")
                            .font(.system(size: 28, weight: .bold, design: .rounded))
                            .monospacedDigit()
                            .foregroundStyle(entry.isOver ? Color(red: 0.78, green: 0.35, blue: 0.23) : .primary)
                            .minimumScaleFactor(0.6)
                            .lineLimit(1)
                    } else {
                        Text("\(entry.consumed)")
                            .font(.system(size: 28, weight: .bold, design: .rounded))
                            .monospacedDigit()
                            .minimumScaleFactor(0.6)
                            .lineLimit(1)
                    }
                }
            }
            .frame(maxWidth: 100, maxHeight: 100)

            // Status label
            if entry.hasBudget {
                Text(entry.isOver ? "over" : entry.isOnTarget ? "on target" : "remaining")
                    .font(.system(size: 12, weight: .semibold, design: .rounded))
                    .foregroundStyle(entry.isOver ? Color(red: 0.78, green: 0.35, blue: 0.23) : .secondary)
            } else {
                Text("calories")
                    .font(.system(size: 12, weight: .semibold, design: .rounded))
                    .foregroundStyle(.secondary)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

// MARK: - Home Screen: Medium Widget

struct MediumCalorieView: View {
    let entry: CalorieEntry

    private var ringColor: Color {
        if entry.isOver { return Color(red: 0.78, green: 0.35, blue: 0.23) }
        if entry.isOnTarget { return Color(red: 0.23, green: 0.54, blue: 0.36) }
        return Color(red: 0.18, green: 0.42, blue: 0.25)
    }

    private var barColor: Color { ringColor }

    var body: some View {
        HStack(spacing: 16) {
            // Left: Ring
            ZStack {
                Circle()
                    .stroke(Color.primary.opacity(0.12), lineWidth: 10)

                if entry.hasBudget {
                    Circle()
                        .trim(from: 0, to: entry.progress)
                        .stroke(ringColor, style: StrokeStyle(lineWidth: 10, lineCap: .round))
                        .rotationEffect(.degrees(-90))

                    if entry.isOver {
                        let overshoot = min(Double(entry.consumed - entry.budget) / Double(entry.budget), 1.0)
                        Circle()
                            .trim(from: 0, to: overshoot)
                            .stroke(
                                Color(red: 0.78, green: 0.35, blue: 0.23),
                                style: StrokeStyle(lineWidth: 10, lineCap: .round)
                            )
                            .rotationEffect(.degrees(-90))
                    }
                }

                VStack(spacing: 0) {
                    Text("\(entry.hasBudget ? abs(entry.remaining) : entry.consumed)")
                        .font(.system(size: 28, weight: .bold, design: .rounded))
                        .monospacedDigit()
                        .foregroundStyle(entry.isOver ? Color(red: 0.78, green: 0.35, blue: 0.23) : .primary)
                        .minimumScaleFactor(0.6)
                        .lineLimit(1)

                    Text(statusLabel)
                        .font(.system(size: 10, weight: .semibold, design: .rounded))
                        .foregroundStyle(.secondary)
                }
            }
            .frame(width: 100, height: 100)

            // Right: Details
            VStack(alignment: .leading, spacing: 8) {
                // Progress bar
                if entry.hasBudget {
                    VStack(alignment: .leading, spacing: 4) {
                        GeometryReader { geo in
                            ZStack(alignment: .leading) {
                                Capsule()
                                    .fill(Color.primary.opacity(0.1))
                                    .frame(height: 8)

                                Capsule()
                                    .fill(barColor)
                                    .frame(
                                        width: max(geo.size.width * entry.progress, 8),
                                        height: 8
                                    )
                            }
                        }
                        .frame(height: 8)
                    }
                }

                // Stats
                HStack(spacing: 4) {
                    Image(systemName: "fork.knife")
                        .font(.system(size: 11))
                        .foregroundStyle(.secondary)
                    Text("\(entry.consumed)")
                        .font(.system(size: 14, weight: .bold, design: .rounded))
                        .monospacedDigit()
                    Text("eaten")
                        .font(.system(size: 12, weight: .medium, design: .rounded))
                        .foregroundStyle(.secondary)
                }

                if entry.hasBudget {
                    HStack(spacing: 4) {
                        Image(systemName: "target")
                            .font(.system(size: 11))
                            .foregroundStyle(.secondary)
                        Text("\(entry.budget)")
                            .font(.system(size: 14, weight: .bold, design: .rounded))
                            .monospacedDigit()
                        Text("budget")
                            .font(.system(size: 12, weight: .medium, design: .rounded))
                            .foregroundStyle(.secondary)
                    }
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private var statusLabel: String {
        if !entry.hasBudget { return "cal" }
        if entry.isOnTarget { return "on target" }
        if entry.isOver { return "over" }
        return "remaining"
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
            .tint(entry.isOver ? .red : .green)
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
                Text("Calories")
                    .font(.system(size: 13, weight: .semibold, design: .rounded))
            }

            if entry.hasBudget {
                Text("\(abs(entry.remaining)) \(entry.isOver ? "over" : "remaining")")
                    .font(.system(size: 16, weight: .bold, design: .rounded))
                    .monospacedDigit()
                    .minimumScaleFactor(0.7)

                Gauge(value: entry.progress) {
                    EmptyView()
                }
                .gaugeStyle(.accessoryLinear)
                .tint(entry.isOver ? .red : .green)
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
        if entry.hasBudget {
            Text("\(entry.consumed) / \(entry.budget) cal")
        } else {
            Text("\(entry.consumed) cal eaten")
        }
    }
}

// MARK: - Previews

#Preview("Small", as: .systemSmall) {
    CalorieWidget()
} timeline: {
    CalorieEntry(date: Date(), consumed: 1200, budget: 2000)
    CalorieEntry(date: Date(), consumed: 2200, budget: 2000)
    CalorieEntry(date: Date(), consumed: 1995, budget: 2000)
    CalorieEntry(date: Date(), consumed: 800, budget: 0)
}

#Preview("Medium", as: .systemMedium) {
    CalorieWidget()
} timeline: {
    CalorieEntry(date: Date(), consumed: 1200, budget: 2000)
    CalorieEntry(date: Date(), consumed: 2200, budget: 2000)
}

#Preview("Circular", as: .accessoryCircular) {
    CalorieWidget()
} timeline: {
    CalorieEntry(date: Date(), consumed: 1200, budget: 2000)
}

#Preview("Rectangular", as: .accessoryRectangular) {
    CalorieWidget()
} timeline: {
    CalorieEntry(date: Date(), consumed: 1200, budget: 2000)
}

#Preview("Inline", as: .accessoryInline) {
    CalorieWidget()
} timeline: {
    CalorieEntry(date: Date(), consumed: 1200, budget: 2000)
}
