import SwiftUI

struct FeedCard: View {
    let item: FeedItem
    let currentUserId: String?
    let onReact: (String) async -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.sm) {
            // Header: avatar + name + time
            HStack(spacing: Spacing.sm) {
                AvatarView(displayName: item.memberName, photoURL: item.memberPhotoURL, size: 34)

                VStack(alignment: .leading, spacing: 2) {
                    Text(item.memberName ?? "Member")
                        .font(.subheadline)
                        .fontWeight(.semibold)

                    Text(relativeTime(from: item.date))
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }

                Spacer()

                // Type badge
                switch item.content {
                case .meal:
                    Image(systemName: "fork.knife")
                        .font(.caption)
                        .foregroundStyle(.brand)
                        .frame(width: 24, height: 24)
                        .background(.brand.opacity(0.1), in: Circle())
                case .burn:
                    Image(systemName: "flame.fill")
                        .font(.caption)
                        .foregroundStyle(.burn)
                        .frame(width: 24, height: 24)
                        .background(.burn.opacity(0.1), in: Circle())
                }
            }

            // Content
            switch item.content {
            case .meal(let meal):
                MealContent(meal: meal)
            case .burn(let burn):
                BurnContent(burn: burn)
            }

            // Reaction bar
            ReactionBar(item: item, currentUserId: currentUserId, onReact: onReact)
        }
        .padding(Spacing.md)
        .background(.background, in: RoundedRectangle(cornerRadius: CornerRadius.md))
        .shadow(color: .black.opacity(0.04), radius: 6, y: 2)
    }

    private func relativeTime(from date: Date) -> String {
        let secs = Date().timeIntervalSince(date)
        if secs < 60 { return "just now" }
        if secs < 3600 { return "\(Int(secs / 60))m ago" }
        if secs < 86400 { return "\(Int(secs / 3600))h ago" }
        return "\(Int(secs / 86400))d ago"
    }
}

// MARK: - Meal content

private struct MealContent: View {
    let meal: APIMeal

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.xs) {
            HStack {
                Text(meal.name)
                    .font(.body)
                    .fontWeight(.medium)
                    .lineLimit(2)

                Spacer()

                Text("\(meal.calories) kcal")
                    .font(.subheadline)
                    .fontWeight(.semibold)
                    .foregroundStyle(.brand)
            }

            HStack(spacing: Spacing.sm) {
                MacroChip(label: "P", value: meal.proteinG, color: .protein)
                MacroChip(label: "C", value: meal.carbsG, color: .carbs)
                MacroChip(label: "F", value: meal.fatG, color: .fat)

                if let mealType = meal.mealType {
                    Spacer()
                    Text(mealType.capitalized)
                        .font(.caption2)
                        .fontWeight(.semibold)
                        .padding(.horizontal, 6)
                        .padding(.vertical, 2)
                        .background(.fill.quaternary, in: Capsule())
                        .foregroundStyle(.secondary)
                }
            }
        }
    }
}

// MARK: - Burn content

private struct BurnContent: View {
    let burn: APIBurn

    var body: some View {
        HStack {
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

                    if let duration = burn.durationMinutes {
                        Text("·")
                            .foregroundStyle(.quaternary)
                        Text("\(duration) min")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                }
            }
            Spacer()
        }
    }
}

// MARK: - Helpers

private struct MacroChip: View {
    let label: String
    let value: Int
    let color: Color

    var body: some View {
        HStack(spacing: 2) {
            Text(label)
                .font(.caption2)
                .fontWeight(.bold)
                .foregroundStyle(color)
            Text("\(value)g")
                .font(.caption2)
                .foregroundStyle(.secondary)
        }
    }
}

struct AvatarView: View {
    let displayName: String?
    let photoURL: String?
    let size: CGFloat

    var body: some View {
        if let urlStr = photoURL, let url = URL(string: urlStr) {
            AsyncImage(url: url) { image in
                image.resizable().scaledToFill()
            } placeholder: {
                initialsView
            }
            .frame(width: size, height: size)
            .clipShape(Circle())
        } else {
            initialsView
                .frame(width: size, height: size)
        }
    }

    private var initialsView: some View {
        let initials = displayName.flatMap {
            $0.components(separatedBy: " ").prefix(2).compactMap { $0.first }.map(String.init).joined()
        } ?? "?"
        return ZStack {
            Circle().fill(.brand.opacity(0.15))
            Text(initials.prefix(2))
                .font(.system(size: size * 0.4, weight: .semibold))
                .foregroundStyle(.brand)
        }
    }
}
