import SwiftUI

struct ChallengesView: View {
    @Environment(AuthService.self) private var auth
    @Environment(ChallengeService.self) private var challengeService

    var body: some View {
        NavigationStack {
            Group {
                if challengeService.isLoading && challengeService.challenges.isEmpty {
                    ProgressView()
                        .tint(.brand)
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                } else if let error = challengeService.error, challengeService.challenges.isEmpty {
                    ContentUnavailableView {
                        Label("Something Went Wrong", systemImage: "exclamationmark.triangle")
                    } description: {
                        Text(error)
                    } actions: {
                        Button("Try Again") {
                            Task { await refresh() }
                        }
                    }
                } else if challengeService.challenges.isEmpty {
                    ContentUnavailableView {
                        Label("No Challenges Yet", systemImage: "target")
                    } description: {
                        Text("Check back soon for new challenges!")
                    }
                } else {
                    challengeList
                }
            }
            .navigationTitle("Challenges")
            .task { await refresh() }
            .refreshable { await refresh() }
        }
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
    private var challengeList: some View {
        let active = challengeService.challenges.filter { $0.startDate <= today && $0.endDate >= today }
        let upcoming = challengeService.challenges.filter { $0.startDate > today }

        List {
            if !active.isEmpty {
                Section("Active") {
                    ForEach(active) { challenge in
                        NavigationLink(value: challenge.id) {
                            ChallengeRow(challenge: challenge)
                        }
                    }
                }
            }

            if !upcoming.isEmpty {
                Section("Upcoming") {
                    ForEach(upcoming) { challenge in
                        NavigationLink(value: challenge.id) {
                            ChallengeRow(challenge: challenge)
                        }
                    }
                }
            }
        }
        .listStyle(.insetGrouped)
        .navigationDestination(for: String.self) { challengeId in
            ChallengeDetailView(challengeId: challengeId)
        }
    }
}

private struct ChallengeRow: View {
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
