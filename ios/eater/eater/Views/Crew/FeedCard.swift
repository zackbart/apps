import SwiftUI

struct FeedCard: View {
    let item: FeedItem
    let currentUserId: String?
    let onReact: (String) async -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            // Header: avatar + name + time on the left; the activity's calories
            // and descriptor (meal type / duration) ride in the top-right corner.
            HStack(alignment: .top, spacing: Spacing.sm) {
                AvatarView(displayName: item.memberName, photoURL: item.memberPhotoURL, size: 34)

                VStack(alignment: .leading, spacing: 2) {
                    Text(item.memberName ?? "Member")
                        .font(.subheadline)
                        .fontWeight(.semibold)

                    Text(relativeTime(from: item.date))
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }

                Spacer(minLength: Spacing.sm)

                VStack(alignment: .trailing, spacing: 2) {
                    Text(accentText)
                        .font(.subheadline)
                        .fontWeight(.semibold)
                        .foregroundStyle(accentColor)

                    if let descriptor {
                        Text(descriptor)
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                }
                .fixedSize()
            }
            .padding(.horizontal, Spacing.md)
            .padding(.top, Spacing.md)

            // Shared expandable activity row — just the type icon tile + title
            // here; macros stay hidden until the card is expanded (then the
            // detail grid carries them), and calories live in the header above.
            switch item.content {
            case .meal(let meal):
                ActivityRow(
                    icon: "fork.knife",
                    iconColor: .brand,
                    title: meal.name,
                    titleLineLimit: 2
                ) {
                    mealDetail(meal)
                }
            case .burn(let burn):
                ActivityRow(
                    icon: "flame.fill",
                    iconColor: .burn,
                    title: burn.activityName
                ) {
                    ActivityStatGrid(stats: burnStats(burn))
                }
            }

            // Reaction bar
            ReactionBar(item: item, currentUserId: currentUserId, onReact: onReact)
                .padding(.horizontal, Spacing.md)
                .padding(.bottom, Spacing.md)
        }
        .background(.background, in: RoundedRectangle(cornerRadius: CornerRadius.md))
        .shadow(color: .black.opacity(0.04), radius: 6, y: 2)
    }

    // MARK: - Header accent (top-right corner)

    /// Calories line, shown on the same row as the member's name.
    private var accentText: String {
        switch item.content {
        case .meal(let meal): return "\(meal.calories) kcal"
        case .burn(let burn): return "-\(burn.calories) kcal"
        }
    }

    private var accentColor: Color {
        switch item.content {
        case .meal: return .brand
        case .burn: return .burn
        }
    }

    /// Secondary descriptor beneath the calories: meal type for meals, duration
    /// for burns. Nil when neither is available.
    private var descriptor: String? {
        switch item.content {
        case .meal(let meal):
            guard let mealType = meal.mealType, !mealType.isEmpty else { return nil }
            return mealType.capitalized
        case .burn(let burn):
            guard let mins = burn.durationMinutes, mins > 0 else { return nil }
            return "\(mins) min"
        }
    }

    // MARK: - Expanded detail

    @ViewBuilder
    private func mealDetail(_ meal: APIMeal) -> some View {
        VStack(alignment: .leading, spacing: Spacing.sm) {
            MacroGrid(
                calories: meal.calories,
                protein: meal.proteinG,
                carbs: meal.carbsG,
                fat: meal.fatG
            )

            let notes = meal.portionNotes ?? meal.description
            if let notes, !notes.isEmpty {
                Text(notes)
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
    }

    private func burnStats(_ burn: APIBurn) -> [ActivityStat] {
        var out = [
            ActivityStat(value: "\(burn.calories)", label: "CAL", color: .burn, icon: "flame.fill")
        ]
        if let mins = burn.durationMinutes, mins > 0 {
            out.append(ActivityStat(value: "\(mins)m", label: "DURATION", color: .brand, icon: "clock.fill"))
        }
        return out
    }

    private func relativeTime(from date: Date) -> String {
        let secs = Date().timeIntervalSince(date)
        if secs < 60 { return "just now" }
        if secs < 3600 { return "\(Int(secs / 60))m ago" }
        if secs < 86400 { return "\(Int(secs / 3600))h ago" }
        return "\(Int(secs / 86400))d ago"
    }
}

// MARK: - Avatar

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
