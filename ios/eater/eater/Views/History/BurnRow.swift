import SwiftUI

struct BurnRow: View {
    let burn: Burn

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

                HStack(spacing: 6) {
                    Text("-\(burn.calories) kcal")
                        .font(.subheadline)
                        .fontWeight(.semibold)
                        .foregroundStyle(.burn)

                    Text("·")
                        .foregroundStyle(.quaternary)

                    Text(burn.date, format: .dateTime.hour().minute())
                        .font(.caption)
                        .foregroundStyle(.secondary)

                    if let duration = burn.durationMinutes {
                        Text("·")
                            .foregroundStyle(.quaternary)
                        Text("\(duration) min")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }

                    SourceBadge(source: burn.source)
                }
            }

            Spacer(minLength: 0)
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
