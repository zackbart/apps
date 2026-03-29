import SwiftUI

struct BurnRow: View {
    let burn: Burn

    var body: some View {
        HStack {
            Image(systemName: "flame.fill")
                .foregroundStyle(.burn)
                .frame(width: 28, height: 28)
                .background(.burn.opacity(0.15), in: Circle())

            VStack(alignment: .leading, spacing: Spacing.xs) {
                Text(burn.activityName)
                    .font(.callout)
                    .fontWeight(.medium)
                    .lineLimit(1)

                HStack(spacing: 6) {
                    SourceBadge(source: burn.source)
                    if let duration = burn.durationMinutes {
                        Text("\(duration) min")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                }
            }

            Spacer()

            VStack(alignment: .trailing, spacing: Spacing.xs) {
                Text("\(burn.calories) kcal")
                    .font(.callout)
                    .fontWeight(.semibold)
                    .foregroundStyle(.burn)

                Text(burn.date, format: .dateTime.hour().minute())
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
        }
        .padding(Spacing.md)
        .accessibilityElement(children: .combine)
        .accessibilityLabel("\(burn.activityName), \(burn.calories) calories burned, source: \(burn.source)")
    }
}

#Preview {
    BurnRow(burn: PreviewData.burn)
        .padding()
}
