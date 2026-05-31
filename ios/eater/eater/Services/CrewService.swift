import Foundation

@Observable @MainActor
final class CrewService {
    // Published state
    var crew: CrewDetail?
    var browseCandidates: [CrewSummary] = []
    var feed: [FeedItem] = []
    /// Whether the current user may create a crew (server-gated; admins only).
    var isAdmin = false
    var isLoading = false
    var isBrowseLoading = false
    var isFeedLoading = false
    var error: String?

    private static var apiBaseURL: String { Config.apiBaseURL }
    private static var deviceTimezone: String { TimeZone.current.identifier }

    // MARK: - Orchestrated load

    /// Full reload of the crew tab. Warm path (already in a crew) refreshes the crew
    /// summary and feed concurrently; cold path resolves membership first, then loads
    /// the feed or the browse list. Used by pull-to-refresh and after mutations.
    func refresh(idToken: String) async {
        if crew != nil {
            // Warm: membership is known — fetch crew + feed concurrently.
            async let crewLoad: Void = loadCrew(idToken: idToken)
            async let feedLoad: Void = loadFeed(idToken: idToken)
            _ = await (crewLoad, feedLoad)
            // Membership may have ended elsewhere; drop the stale feed and fall back
            // to the browse list so the user isn't stranded on an empty crew view.
            if crew == nil {
                feed = []
                await browseCrews(idToken: idToken)
            }
        } else {
            // Cold: membership unknown until loadCrew returns. There's no await between
            // loadCrew finishing and browseCrews setting its loading flag, so the browse
            // spinner is in place before SwiftUI re-renders — no empty-state flash.
            await loadCrew(idToken: idToken)
            if crew != nil {
                await loadFeed(idToken: idToken)
            } else {
                await browseCrews(idToken: idToken)
            }
        }
    }

    /// The signed-in user whose data is currently cached. Drives cross-user cache
    /// invalidation so a new sign-in never sees the previous user's crew.
    private var loadedUserId: String?
    /// Whether a load has completed successfully for `loadedUserId`. Tracked explicitly
    /// (rather than inferred from empty data) so a valid "no crew / no candidates" result
    /// still counts as loaded and isn't re-fetched on every tab switch.
    private var hasLoaded = false

    /// Loads only when needed: the first appearance, a retry after a failed load, or when
    /// the signed-in user changed. Once a load succeeds, the cached state survives tab
    /// switches — pull-to-refresh and mutations are the refresh triggers.
    func loadIfNeeded(idToken: String, userId: String?) async {
        // Already loaded for the current user — reuse the cache (an empty browse result
        // counts as loaded too).
        if hasLoaded && loadedUserId == userId { return }
        // First load, or the signed-in user changed — drop any prior user's cached data.
        if loadedUserId != userId {
            crew = nil
            feed = []
            browseCandidates = []
        }
        await refresh(idToken: idToken)
        // Mark loaded only on success, so a failed first load retries on next appearance.
        if error == nil {
            hasLoaded = true
            loadedUserId = userId
        }
    }

    /// Clears all cached crew state. Call on sign-out so a signed-out singleton holds
    /// no prior user's data.
    func reset() {
        crew = nil
        feed = []
        browseCandidates = []
        isAdmin = false
        error = nil
        hasLoaded = false
        loadedUserId = nil
    }

    // MARK: - Load Mine

    /// Loads the caller's current crew (or nil if not in one).
    func loadCrew(idToken: String) async {
        isLoading = true
        error = nil
        defer { isLoading = false }

        guard let url = URL(string: "\(Self.apiBaseURL)/crews/mine") else { return }
        var request = URLRequest(url: url)
        request.setValue("Bearer \(idToken)", forHTTPHeaderField: "Authorization")
        request.setValue(Self.deviceTimezone, forHTTPHeaderField: "X-Timezone")
        request.timeoutInterval = 15

        do {
            let (data, response) = try await URLSession.shared.data(for: request)
            guard (response as? HTTPURLResponse)?.statusCode == 200 else { return }
            let decoded = try JSONDecoder().decode(MineResponse.self, from: data)
            crew = decoded.crew
            isAdmin = decoded.isAdmin ?? false
        } catch {
            print("CrewService.loadCrew error: \(error)")
            self.error = "Unable to load crew. Please try again."
        }
    }

    // MARK: - Browse

    /// Fetches joinable crews (GET /crews).
    func browseCrews(idToken: String) async {
        isBrowseLoading = true
        defer { isBrowseLoading = false }

        guard let url = URL(string: "\(Self.apiBaseURL)/crews") else { return }
        var request = URLRequest(url: url)
        request.setValue("Bearer \(idToken)", forHTTPHeaderField: "Authorization")
        request.setValue(Self.deviceTimezone, forHTTPHeaderField: "X-Timezone")
        request.timeoutInterval = 15

        do {
            let (data, response) = try await URLSession.shared.data(for: request)
            guard (response as? HTTPURLResponse)?.statusCode == 200 else { return }
            browseCandidates = try JSONDecoder().decode([CrewSummary].self, from: data)
        } catch {
            print("CrewService.browseCrews error: \(error)")
        }
    }

    // MARK: - Create

    /// Creates a new crew. Returns true on success.
    func createCrew(name: String, idToken: String) async -> Bool {
        guard let url = URL(string: "\(Self.apiBaseURL)/crews") else { return false }
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("Bearer \(idToken)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue(Self.deviceTimezone, forHTTPHeaderField: "X-Timezone")
        request.timeoutInterval = 15

        do {
            request.httpBody = try JSONSerialization.data(withJSONObject: ["name": name])
            let (_, response) = try await URLSession.shared.data(for: request)
            let status = (response as? HTTPURLResponse)?.statusCode ?? 0
            if status == 201 {
                return true
            } else if status == 409 {
                error = "You're already in a crew."
            } else {
                error = "Failed to create crew."
            }
        } catch {
            print("CrewService.createCrew error: \(error)")
            self.error = "Failed to create crew."
        }
        return false
    }

    // MARK: - Join

    /// Joins an existing crew by id. Returns true on success.
    func joinCrew(id: String, idToken: String) async -> Bool {
        guard let url = URL(string: "\(Self.apiBaseURL)/crews/\(id)/join") else { return false }
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("Bearer \(idToken)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue(Self.deviceTimezone, forHTTPHeaderField: "X-Timezone")
        request.timeoutInterval = 15
        request.httpBody = try? JSONSerialization.data(withJSONObject: [:] as [String: Any])

        do {
            let (_, response) = try await URLSession.shared.data(for: request)
            let status = (response as? HTTPURLResponse)?.statusCode ?? 0
            if status == 200 {
                return true
            } else if status == 409 {
                error = "You're already in a crew."
            } else if status == 404 {
                error = "Crew not found."
            } else {
                error = "Failed to join crew."
            }
        } catch {
            print("CrewService.joinCrew error: \(error)")
            self.error = "Failed to join crew."
        }
        return false
    }

    // MARK: - Leave

    /// Leaves the caller's current crew. Returns true on success.
    func leaveCrew(idToken: String) async -> Bool {
        guard let url = URL(string: "\(Self.apiBaseURL)/crews/leave") else { return false }
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("Bearer \(idToken)", forHTTPHeaderField: "Authorization")
        request.setValue(Self.deviceTimezone, forHTTPHeaderField: "X-Timezone")
        request.timeoutInterval = 15

        do {
            let (_, response) = try await URLSession.shared.data(for: request)
            return (response as? HTTPURLResponse)?.statusCode == 200
        } catch {
            print("CrewService.leaveCrew error: \(error)")
        }
        return false
    }

    // MARK: - Feed

    /// Loads today's crew feed.
    func loadFeed(idToken: String) async {
        isFeedLoading = true
        defer { isFeedLoading = false }

        guard let url = URL(string: "\(Self.apiBaseURL)/crews/feed") else { return }
        var request = URLRequest(url: url)
        request.setValue("Bearer \(idToken)", forHTTPHeaderField: "Authorization")
        request.setValue(Self.deviceTimezone, forHTTPHeaderField: "X-Timezone")
        request.timeoutInterval = 15

        do {
            let (data, response) = try await URLSession.shared.data(for: request)
            guard (response as? HTTPURLResponse)?.statusCode == 200 else { return }
            feed = try JSONDecoder().decode([FeedItem].self, from: data)
        } catch {
            print("CrewService.loadFeed error: \(error)")
        }
    }

    // MARK: - Member Profile

    /// Returns the profile for a crew member.
    func loadMemberProfile(uid: String, idToken: String) async -> MemberProfileResponse? {
        guard let url = URL(string: "\(Self.apiBaseURL)/crews/members/\(uid)/profile") else { return nil }
        var request = URLRequest(url: url)
        request.setValue("Bearer \(idToken)", forHTTPHeaderField: "Authorization")
        request.setValue(Self.deviceTimezone, forHTTPHeaderField: "X-Timezone")
        request.timeoutInterval = 15

        do {
            let (data, response) = try await URLSession.shared.data(for: request)
            guard (response as? HTTPURLResponse)?.statusCode == 200 else { return nil }
            return try JSONDecoder().decode(MemberProfileResponse.self, from: data)
        } catch {
            print("CrewService.loadMemberProfile error: \(error)")
            return nil
        }
    }

    // MARK: - Reactions

    /// Toggles an emoji reaction. Returns the updated reacted state.
    @discardableResult
    func react(targetType: String, targetId: String, emoji: String, idToken: String) async -> Bool {
        guard let url = URL(string: "\(Self.apiBaseURL)/crews/reactions") else { return false }
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("Bearer \(idToken)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue(Self.deviceTimezone, forHTTPHeaderField: "X-Timezone")
        request.timeoutInterval = 15

        do {
            request.httpBody = try JSONSerialization.data(withJSONObject: [
                "targetType": targetType,
                "targetId": targetId,
                "emoji": emoji,
            ])
            let (data, response) = try await URLSession.shared.data(for: request)
            guard (response as? HTTPURLResponse)?.statusCode == 200 else { return false }
            let result = try JSONDecoder().decode(ReactResponse.self, from: data)
            return result.reacted
        } catch {
            print("CrewService.react error: \(error)")
            return false
        }
    }

    private struct ReactResponse: Codable {
        let reacted: Bool
        let emoji: String
    }
}

// MARK: - Preview helper

extension CrewService {
    static var preview: CrewService {
        let s = CrewService()
        s.crew = CrewDetail(
            id: "crew-1",
            name: "Fam Squad",
            members: [
                CrewMember(uid: "uid-1", displayName: "Zack", photoURL: nil,
                           today: MemberToday(calories: 1420, proteinG: 95, carbsG: 140, fatG: 55, mealCount: 3, burnedCalories: 320)),
                CrewMember(uid: "uid-2", displayName: "Alex", photoURL: nil,
                           today: MemberToday(calories: 980, proteinG: 60, carbsG: 120, fatG: 40, mealCount: 2, burnedCalories: 0)),
            ]
        )
        return s
    }

    static var previewNoCrew: CrewService {
        let s = CrewService()
        s.browseCandidates = [
            CrewSummary(id: "crew-1", name: "Fam Squad", memberCount: 3, memberPreview: [
                CrewSummary.MemberPreview(displayName: "Zack", photoURL: nil),
            ]),
        ]
        return s
    }
}
