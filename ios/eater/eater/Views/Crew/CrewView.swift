import SwiftUI

// MARK: - Navigation destination values

private enum CrewDestination: Hashable {
    case challengeDetail(String)      // challenge id
    case memberProfile(String)        // member uid
}

// MARK: - CrewView

struct CrewView: View {
    @Environment(AuthService.self) private var auth
    @Environment(CrewService.self) private var crewService
    @Environment(ChallengeService.self) private var challengeService

    var body: some View {
        NavigationStack {
            Group {
                // Full-screen spinner only on the first load, when there is no cached
                // data to show. Subsequent refreshes render stale data underneath.
                if crewService.isLoading && crewService.crew == nil && crewService.browseCandidates.isEmpty {
                    ProgressView()
                        .tint(.brand)
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                } else if let crew = crewService.crew {
                    inCrewView(crew)
                } else {
                    browseView
                }
            }
            .navigationTitle("Crew")
            .toolbar {
                // Crews are seeded (created out-of-band), not created in-app.
                // Only a "Leave" affordance is shown, and only when in a crew.
                if crewService.crew != nil {
                    ToolbarItem(placement: .topBarTrailing) {
                        Menu {
                            Button(role: .destructive) {
                                Task { await leaveCrew() }
                            } label: {
                                Label("Leave Crew", systemImage: "rectangle.portrait.and.arrow.right")
                            }
                        } label: {
                            Image(systemName: "ellipsis.circle")
                        }
                    }
                }
            }
            // Unified navigationDestination for challenges AND member profiles
            .navigationDestination(for: CrewDestination.self) { dest in
                switch dest {
                case .challengeDetail(let id):
                    ChallengeDetailView(challengeId: id)
                case .memberProfile(let uid):
                    MemberProfileView(uid: uid)
                }
            }
            // ChallengesSection emits plain String values (challenge ids)
            .navigationDestination(for: String.self) { challengeId in
                ChallengeDetailView(challengeId: challengeId)
            }
            .task(id: auth.userId) { await loadIfNeeded() }
            .refreshable { await refresh() }
        }
    }

    // MARK: - In-crew view

    @ViewBuilder
    private func inCrewView(_ crew: CrewDetail) -> some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 0) {
                // ── (a) Member avatar strip ──────────────────────────────
                memberStrip(crew.members)
                    .padding(.horizontal, Spacing.md)
                    .padding(.top, Spacing.md)
                    .padding(.bottom, Spacing.sm)

                Divider()
                    .padding(.horizontal, Spacing.md)
                    .padding(.vertical, Spacing.sm)

                // ── (b) Challenges section ───────────────────────────────
                Text("Challenges")
                    .font(.headline)
                    .padding(.horizontal, Spacing.md)
                    .padding(.bottom, Spacing.xs)

                // VStack-friendly section — renders inline, no nested scroll view.
                ChallengesSection(showHeader: false)

                Divider()
                    .padding(.horizontal, Spacing.md)
                    .padding(.vertical, Spacing.sm)

                // ── (c) Feed ─────────────────────────────────────────────
                HStack {
                    Text("Today's Feed")
                        .font(.headline)
                    Spacer()
                    if crewService.isFeedLoading {
                        ProgressView().tint(.brand).scaleEffect(0.75)
                    }
                }
                .padding(.horizontal, Spacing.md)
                .padding(.bottom, Spacing.xs)

                if crewService.feed.isEmpty && !crewService.isFeedLoading {
                    ContentUnavailableView {
                        Label("No Activity Yet", systemImage: "fork.knife")
                    } description: {
                        Text("Meals and workouts logged today will appear here.")
                    }
                    .padding(.top, Spacing.lg)
                } else {
                    LazyVStack(spacing: Spacing.sm) {
                        ForEach(crewService.feed) { item in
                            FeedCard(
                                item: item,
                                currentUserId: auth.userId
                            ) { emoji in
                                await toggleReaction(item: item, emoji: emoji)
                            }
                        }
                    }
                    .padding(.horizontal, Spacing.md)
                    .padding(.bottom, Spacing.lg)
                }
            }
        }
    }

    // MARK: - Member strip

    @ViewBuilder
    private func memberStrip(_ members: [CrewMember]) -> some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: Spacing.md) {
                ForEach(members) { member in
                    NavigationLink(value: CrewDestination.memberProfile(member.uid)) {
                        MemberChip(member: member)
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(.vertical, Spacing.xs)
        }
    }

    // MARK: - Browse view (no crew)

    @ViewBuilder
    private var browseView: some View {
        Group {
            // Spinner only when there are no cached candidates to show.
            if crewService.isBrowseLoading && crewService.browseCandidates.isEmpty {
                ProgressView()
                    .tint(.brand)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else if crewService.browseCandidates.isEmpty {
                ContentUnavailableView {
                    Label("No Crews Available", systemImage: "person.2")
                } description: {
                    Text("Once a crew is set up, it'll show here for you to join.")
                }
            } else {
                List(crewService.browseCandidates) { summary in
                    CrewBrowseRow(summary: summary) {
                        Task { await joinCrew(id: summary.id) }
                    }
                }
                .listStyle(.insetGrouped)
            }
        }
    }

    // MARK: - Actions

    /// First-appearance / user-change load — only fetches when needed (see CrewService).
    private func loadIfNeeded() async {
        guard let token = try? await auth.getIDToken() else { return }
        await crewService.loadIfNeeded(idToken: token, userId: auth.userId)
    }

    /// Full reload — pull-to-refresh and post-mutation refreshes.
    private func refresh() async {
        guard let token = try? await auth.getIDToken() else { return }
        await crewService.refresh(idToken: token)
    }

    private func joinCrew(id: String) async {
        guard let token = try? await auth.getIDToken() else { return }
        let success = await crewService.joinCrew(id: id, idToken: token)
        if success { await refresh() }
    }

    private func leaveCrew() async {
        guard let token = try? await auth.getIDToken() else { return }
        let success = await crewService.leaveCrew(idToken: token)
        if success {
            crewService.crew = nil
            await refresh()
        }
    }

    private func toggleReaction(item: FeedItem, emoji: String) async {
        guard let token = try? await auth.getIDToken() else { return }
        let targetType: String
        switch item.content {
        case .meal: targetType = "meal"
        case .burn: targetType = "burn"
        }
        await crewService.react(targetType: targetType, targetId: item.id, emoji: emoji, idToken: token)
        // Refresh feed to get updated reaction counts
        await crewService.loadFeed(idToken: token)
    }
}

// MARK: - Member chip

private struct MemberChip: View {
    let member: CrewMember

    var body: some View {
        VStack(spacing: Spacing.xs) {
            AvatarView(displayName: member.displayName, photoURL: member.photoURL, size: 48)

            Text(member.displayName?.components(separatedBy: " ").first ?? "?")
                .font(.caption2)
                .fontWeight(.medium)
                .lineLimit(1)

            Text("\(member.today.calories) kcal")
                .font(.caption2)
                .foregroundStyle(.secondary)
                .monospacedDigit()
        }
        .frame(width: 64)
    }
}

// MARK: - Browse row

private struct CrewBrowseRow: View {
    let summary: CrewSummary
    let onJoin: () -> Void

    var body: some View {
        HStack(spacing: Spacing.sm) {
            VStack(alignment: .leading, spacing: 2) {
                Text(summary.name)
                    .font(.body)
                    .fontWeight(.semibold)

                HStack(spacing: -6) {
                    ForEach(Array(summary.memberPreview.prefix(4).enumerated()), id: \.offset) { _, preview in
                        AvatarView(displayName: preview.displayName, photoURL: preview.photoURL, size: 20)
                            .overlay(Circle().strokeBorder(.background, lineWidth: 1))
                    }
                }

                Text("\(summary.memberCount) member\(summary.memberCount == 1 ? "" : "s")")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }

            Spacer()

            Button("Join", action: onJoin)
                .buttonStyle(.borderedProminent)
                .tint(.brand)
                .controlSize(.small)
        }
        .padding(.vertical, Spacing.xs)
    }
}

#Preview("In crew") {
    CrewView()
        .previewEnvironment()
        .environment(CrewService.preview)
}

#Preview("No crew") {
    CrewView()
        .previewEnvironment()
        .environment(CrewService.previewNoCrew)
}
