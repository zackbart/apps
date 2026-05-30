import SwiftUI

private let allowedEmojis = ["❤️", "🔥", "😂", "👀", "💪", "👏"]

struct ReactionBar: View {
    let item: FeedItem
    let currentUserId: String?
    let onReact: (String) async -> Void

    @State private var showPicker = false

    /// Aggregate reactions: emoji → count
    private var aggregated: [(emoji: String, count: Int)] {
        var counts: [String: Int] = [:]
        for r in item.reactions { counts[r.emoji, default: 0] += 1 }
        return counts
            .sorted { $0.key < $1.key }
            .map { (emoji: $0.key, count: $0.value) }
    }

    /// The emoji the current user has already reacted with (if any).
    private var myEmoji: String? {
        item.reactions.first(where: { $0.uid == currentUserId })?.emoji
    }

    var body: some View {
        HStack(spacing: Spacing.xs) {
            // Existing reaction bubbles
            ForEach(aggregated, id: \.emoji) { entry in
                Button {
                    Task { await onReact(entry.emoji) }
                } label: {
                    HStack(spacing: 3) {
                        Text(entry.emoji)
                            .font(.caption)
                        Text("\(entry.count)")
                            .font(.caption2)
                            .fontWeight(.semibold)
                            .foregroundStyle(entry.emoji == myEmoji ? .brand : .secondary)
                    }
                    .padding(.horizontal, 8)
                    .padding(.vertical, 4)
                    .background(
                        entry.emoji == myEmoji
                            ? AnyShapeStyle(.brand.opacity(0.12))
                            : AnyShapeStyle(.fill.quaternary),
                        in: Capsule()
                    )
                    .overlay(
                        Capsule().strokeBorder(
                            entry.emoji == myEmoji ? Color.brand.opacity(0.4) : Color.clear,
                            lineWidth: 1
                        )
                    )
                }
                .buttonStyle(.plain)
            }

            // Add-reaction button
            Button {
                showPicker.toggle()
            } label: {
                Image(systemName: "face.smiling")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .frame(width: 28, height: 28)
                    .background(.fill.quaternary, in: Circle())
            }
            .buttonStyle(.plain)
            .popover(isPresented: $showPicker) {
                EmojiPicker { emoji in
                    showPicker = false
                    Task { await onReact(emoji) }
                }
                .presentationCompactAdaptation(.popover)
            }
        }
    }
}

// MARK: - Emoji Picker

private struct EmojiPicker: View {
    let onSelect: (String) -> Void

    var body: some View {
        HStack(spacing: Spacing.sm) {
            ForEach(allowedEmojis, id: \.self) { emoji in
                Button {
                    onSelect(emoji)
                } label: {
                    Text(emoji)
                        .font(.title2)
                        .frame(width: 40, height: 40)
                }
                .buttonStyle(.plain)
            }
        }
        .padding(Spacing.sm)
    }
}
