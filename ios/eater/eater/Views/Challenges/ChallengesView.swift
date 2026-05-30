import SwiftUI

// MARK: - ChallengesSection
// Embeddable challenge content — no own NavigationStack, no own List wrapper.
// Navigation is driven by the enclosing stack via NavigationLink(value:).

struct ChallengesSection: View {
    @Environment(AuthService.self) private var auth
    @Environment(ChallengeService.self) private var challengeService

    /// If true, renders a leading "Challenges" title; useful when embedded standalone.
    var showHeader: Bool = true

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.sm) {
            if challengeService.isLoading && challengeService.challenges.isEmpty {
                HStack {
                    Spacer()
                    ProgressView()
                        .tint(.brand)
                        .padding(.vertical, Spacing.lg)
                    Spacer()
                }
            } else if challengeService.challenges.isEmpty {
                if showHeader {
                    header("Challenges")
                    Label("No Challenges Yet", systemImage: "target")
                        .foregroundStyle(.secondary)
                        .font(.subheadline)
                        .padding(.horizontal, Spacing.md)
                }
            } else {
                challengeSections
            }
        }
        .task { await refresh() }
    }

    private func refresh() async {
        guard let token = try? await auth.getIDToken() else { return }
        await challengeService.loadChallenges(idToken: token)
    }

    private var today: String {
        let formatter = DateFormatter()
        formatter.dateFormat = "yyyy-MM-dd"
        formatter.timeZone = .current
        return formatter.string(from: Date())
    }

    @ViewBuilder
    private func header(_ title: String) -> some View {
        Text(title)
            .font(.subheadline)
            .fontWeight(.semibold)
            .foregroundStyle(.secondary)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, Spacing.md)
    }

    @ViewBuilder
    private func challengeLink(_ challenge: Challenge) -> some View {
        NavigationLink(value: challenge.id) {
            ChallengeRow(challenge: challenge)
                .padding(.horizontal, Spacing.md)
                .padding(.vertical, Spacing.xs)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    @ViewBuilder
    private var challengeSections: some View {
        let active = challengeService.challenges.filter { $0.startDate <= today && $0.endDate >= today }
        let upcoming = challengeService.challenges.filter { $0.startDate > today }

        if !active.isEmpty {
            header("Active Challenges")
            ForEach(active) { challengeLink($0) }
        }

        if !upcoming.isEmpty {
            header("Upcoming Challenges")
            ForEach(upcoming) { challengeLink($0) }
        }
    }
}

// MARK: - ChallengesView (standalone wrapper — kept for any future standalone use)

struct ChallengesView: View {
    var body: some View {
        NavigationStack {
            ScrollView {
                ChallengesSection()
                    .padding(.vertical, Spacing.md)
            }
            .navigationTitle("Challenges")
            .navigationDestination(for: String.self) { challengeId in
                ChallengeDetailView(challengeId: challengeId)
            }
        }
    }
}

// MARK: - ChallengeRow (private reusable row)

struct ChallengeRow: View {
    let challenge: Challenge

    private var icon: String {
        switch challenge.criteria.type {
        case "logging_streak": return "flame.fill"
        case "protein_target": return "target"
        default: return "trophy.fill"
        }
    }

    private var dateRange: String {
        let start = Self.parseDate(challenge.startDate)
        let end = Self.parseDate(challenge.endDate)
        let fmt = DateFormatter()
        fmt.dateFormat = "MMM d"
        return "\(fmt.string(from: start)) – \(fmt.string(from: end))"
    }

    var body: some View {
        HStack(spacing: 12) {
            Image(systemName: icon)
                .font(.system(size: 16, weight: .semibold))
                .foregroundStyle(.brand)
                .frame(width: 36, height: 36)
                .background(.brand.opacity(0.12), in: RoundedRectangle(cornerRadius: 10))

            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 6) {
                    Text(challenge.name)
                        .font(.subheadline)
                        .fontWeight(.semibold)
                        .lineLimit(1)

                    if challenge.completed {
                        Text("Done")
                            .font(.caption2)
                            .fontWeight(.semibold)
                            .padding(.horizontal, 6)
                            .padding(.vertical, 2)
                            .background(.green.opacity(0.15))
                            .foregroundStyle(.green)
                            .clipShape(Capsule())
                    } else if challenge.joined {
                        Text("Joined")
                            .font(.caption2)
                            .fontWeight(.semibold)
                            .padding(.horizontal, 6)
                            .padding(.vertical, 2)
                            .background(.secondary.opacity(0.15))
                            .foregroundStyle(.secondary)
                            .clipShape(Capsule())
                    }
                }

                Text(dateRange)
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
        }
        .padding(.vertical, 2)
    }

    private static func parseDate(_ str: String) -> Date {
        let fmt = DateFormatter()
        fmt.dateFormat = "yyyy-MM-dd"
        fmt.timeZone = TimeZone(identifier: "UTC")
        return fmt.date(from: str) ?? Date()
    }
}

#Preview {
    ChallengesView()
        .previewEnvironment()
}
