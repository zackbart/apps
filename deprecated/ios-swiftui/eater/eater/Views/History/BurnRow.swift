import SwiftUI

struct BurnRow: View {
    let burn: Burn

    /// Smart date + time, e.g. "Today, 3:42 PM" / "Yesterday, 7:15 AM" / "Mon, May 26, 6:30 PM".
    /// Past workouts are a flat list (not grouped by day), so each row carries its own date.
    private var whenLabel: String {
        let calendar = Calendar.current
        let time = burn.date.formatted(.dateTime.hour().minute())
        if calendar.isDateInToday(burn.date) {
            return "Today, \(time)"
        } else if calendar.isDateInYesterday(burn.date) {
            return "Yesterday, \(time)"
        }
        let day = burn.date.formatted(.dateTime.weekday(.abbreviated).month(.abbreviated).day())
        return "\(day), \(time)"
    }

    var body: some View {
        HStack(spacing: Spacing.sm) {
            Image(systemName: "flame.fill")
                .foregroundStyle(.burn)
                .frame(width: 28, height: 28)
                .background(.burn.opacity(0.1), in: Circle())

            VStack(alignment: .leading, spacing: Spacing.xs) {
                Text(burn.activityName)
                    .font(.body)
                    .fontWeight(.medium)
                    .lineLimit(1)

                // Date first so it's never the element that gets truncated away
                // when the row is tight; duration/source yield space instead.
                HStack(spacing: 6) {
                    Text(whenLabel)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .layoutPriority(1)

                    if let duration = burn.durationMinutes {
                        Text("·")
                            .foregroundStyle(.quaternary)
                        Text("\(duration) min")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }

                    SourceBadge(source: burn.source)
                }
                .lineLimit(1)
            }

            Spacer(minLength: Spacing.sm)

            // Calories on the trailing edge so they don't crowd the date line.
            Text("-\(burn.calories) kcal")
                .font(.subheadline)
                .fontWeight(.semibold)
                .foregroundStyle(.burn)
                .fixedSize()
        }
        .padding(Spacing.md)
        .accessibilityElement(children: .combine)
        .accessibilityLabel("\(burn.activityName), \(burn.calories) calories burned, \(whenLabel), source: \(burn.source)")
    }
}

#Preview {
    BurnRow(burn: PreviewData.burn)
        .padding()
}
