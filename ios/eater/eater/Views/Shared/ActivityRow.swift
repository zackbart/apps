import SwiftUI

// MARK: - Pills

/// A small label shown beneath an activity's title. `filled` capsules carry a
/// tinted background; unfilled pills render as plain secondary text (used for
/// timestamps). Shared across the Workouts rows and the Crew feed.
struct ActivityPill: Identifiable, Hashable {
    let text: String
    var color: Color = .secondary
    var icon: String? = nil
    var filled: Bool = true

    var id: String { "\(text)-\(filled)" }
}

private struct ActivityPillView: View {
    let pill: ActivityPill

    var body: some View {
        let label = HStack(spacing: 3) {
            if let icon = pill.icon {
                Image(systemName: icon)
                    .font(.system(size: 9, weight: .semibold))
            }
            Text(pill.text)
                .font(.caption)
                .fontWeight(pill.filled ? .semibold : .regular)
        }
        .foregroundStyle(pill.color)

        if pill.filled {
            label
                .padding(.horizontal, Spacing.sm)
                .padding(.vertical, 2)
                .background(pill.color.opacity(0.12), in: Capsule())
                .fixedSize(horizontal: true, vertical: false)
        } else {
            label
                .fixedSize(horizontal: true, vertical: false)
        }
    }
}

// Pills wrap via the shared `FlowLayout` (defined in ClarificationSheet.swift)
// so collapsed rows grow taller instead of clipping trailing pills.

// MARK: - Stat grid (mirrors MacroGrid's cell styling)

/// One value in an expanded activity's detail grid.
struct ActivityStat: Identifiable {
    let value: String
    let label: String
    let color: Color
    let icon: String

    var id: String { label }
}

/// A two-column grid of stat cells, used for completed workouts and crew burns.
struct ActivityStatGrid: View {
    let stats: [ActivityStat]

    private let columns = [
        GridItem(.flexible(), spacing: Spacing.sm),
        GridItem(.flexible(), spacing: Spacing.sm),
    ]

    var body: some View {
        LazyVGrid(columns: columns, spacing: Spacing.sm) {
            ForEach(stats) { stat in
                cell(stat)
            }
        }
    }

    private func cell(_ stat: ActivityStat) -> some View {
        HStack(spacing: 6) {
            Image(systemName: stat.icon)
                .font(.system(size: 9))
                .foregroundStyle(stat.color.opacity(0.5))

            Text(stat.value)
                .font(.subheadline)
                .fontWeight(.bold)
                .monospacedDigit()
                .foregroundStyle(stat.color)

            Text(stat.label)
                .font(.system(size: 9, weight: .semibold))
                .foregroundStyle(stat.color.opacity(0.5))
                .tracking(0.3)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 10)
        .background(stat.color.opacity(0.08), in: RoundedRectangle(cornerRadius: CornerRadius.md))
        .overlay(
            RoundedRectangle(cornerRadius: CornerRadius.md)
                .strokeBorder(stat.color.opacity(0.08), lineWidth: 1)
        )
        .accessibilityElement(children: .combine)
        .accessibilityLabel("\(stat.label): \(stat.value)")
    }
}

// MARK: - ActivityRow

/// The shared, expandable activity row used by the Workouts tab (planned +
/// completed) and the Crew feed (meals + burns). It renders a leading icon
/// tile, a title with a pill subtitle, an optional trailing accent value, and a
/// tap-to-reveal detail area supplied by the caller. Callers own the chrome
/// around it (the Workouts divider card, the Crew avatar header + reactions).
struct ActivityRow<Detail: View>: View {
    let icon: String
    var iconColor: Color = .brand
    let title: String
    var titleLineLimit: Int = 1
    var pills: [ActivityPill] = []
    var accent: String? = nil
    var accentColor: Color = .brand
    var isExpandable: Bool = true
    @ViewBuilder var detail: () -> Detail

    @State private var isExpanded = false

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if isExpandable {
                Button {
                    UIImpactFeedbackGenerator(style: .light).impactOccurred()
                    withAnimation(.snappy) { isExpanded.toggle() }
                } label: {
                    header
                }
                .buttonStyle(.plain)
            } else {
                header
            }

            if isExpandable && isExpanded {
                detail()
                    .padding(.horizontal, Spacing.md)
                    .padding(.bottom, Spacing.md)
                    .transition(.asymmetric(
                        insertion: .opacity.combined(with: .offset(y: -8)),
                        removal: .opacity
                    ))
            }
        }
    }

    private var header: some View {
        HStack(spacing: Spacing.md) {
            Image(systemName: icon)
                .font(.system(size: 16, weight: .semibold))
                .foregroundStyle(iconColor)
                .frame(width: 36, height: 36)
                .background(iconColor.opacity(0.12), in: RoundedRectangle(cornerRadius: 10))
                .accessibilityHidden(true)

            VStack(alignment: .leading, spacing: Spacing.xs) {
                Text(title)
                    .font(.body)
                    .fontWeight(.medium)
                    .foregroundStyle(.primary)
                    .lineLimit(titleLineLimit)

                if !pills.isEmpty {
                    FlowLayout(spacing: 6) {
                        ForEach(pills) { ActivityPillView(pill: $0) }
                    }
                }
            }

            Spacer(minLength: Spacing.sm)

            if let accent {
                Text(accent)
                    .font(.subheadline)
                    .fontWeight(.semibold)
                    .foregroundStyle(accentColor)
                    .fixedSize()
            }

            if isExpandable {
                Image(systemName: "chevron.down")
                    .font(.caption)
                    .foregroundStyle(.quaternary)
                    .rotationEffect(.degrees(isExpanded ? -180 : 0))
                    .accessibilityHidden(true)
            }
        }
        .padding(Spacing.md)
        .contentShape(Rectangle())
    }
}
