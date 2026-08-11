import Foundation

final class OfflineStore {
    static let shared = OfflineStore()
    private let fileURL: URL
    private let decoder = JSONDecoder()
    private let encoder = JSONEncoder()

    private init() {
        let root = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        try? FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        fileURL = root.appending(path: "today.json")
    }

    var bootstrap: Bootstrap? {
        guard let data = try? Data(contentsOf: fileURL) else { return nil }
        return try? decoder.decode(Bootstrap.self, from: data)
    }

    func save(_ bootstrap: Bootstrap) {
        guard let data = try? encoder.encode(bootstrap) else { return }
        try? data.write(to: fileURL, options: .atomic)
    }

    func currentBootstrap() -> Bootstrap? {
        guard let base = bootstrap else { return nil }
        let today = Self.date(in: base.profile.timeZone)
        guard today != base.date else { return base }
        guard let plan = base.plan,
              let schedule = OfflinePlanCatalog.shared.plan(id: plan.id),
              DownloadManager.shared.isDownloaded(base.profile.translationPreference),
              let elapsed = Self.days(from: base.date, to: today), elapsed >= 0 else { return nil }

        var selections: [Reading] = []
        for (trackIndex, track) in schedule.tracks.enumerated() {
            guard let anchor = base.readings.first(where: { $0.trackId == track.id })?.position,
                  !track.entries.isEmpty else { continue }
            let rawPosition = anchor + elapsed
            let position: Int
            if track.kind == "repeat" { position = rawPosition % track.entries.count }
            else {
                guard rawPosition < track.entries.count else { continue }
                position = rawPosition
            }
            for chapter in track.entries[position] {
                selections.append(Reading(
                    listId: .integer(track.legacyListId ?? trackIndex + 1), listName: track.name,
                    listLength: track.entries.count, planId: plan.id, trackId: track.id, trackName: track.name,
                    position: position, reference: "\(chapter.bookName) \(chapter.chapter)",
                    bookCode: chapter.bookCode, chapter: chapter.chapter, verses: [], audio: nil
                ))
            }
        }

        let dayPosition = plan.dayPosition + elapsed
        let finished = schedule.kind == "finite" && dayPosition >= (schedule.totalDays ?? Int.max)
        let offlinePlan = ActivePlan(
            id: plan.id, name: plan.name, shortName: plan.shortName, kind: plan.kind,
            dailyLoad: plan.dailyLoad, duration: plan.duration, shape: plan.shape, blurb: plan.blurb,
            method: plan.method, attribution: plan.attribution, source: plan.source,
            status: finished ? "complete" : "active", startedOn: plan.startedOn,
            dayPosition: finished ? max(0, (schedule.totalDays ?? 1) - 1) : dayPosition,
            day: finished ? (schedule.totalDays ?? plan.day) : dayPosition + 1,
            totalDays: plan.totalDays, controls: plan.controls, tracks: plan.tracks,
            isFinalDay: !finished && schedule.kind == "finite" && dayPosition == (schedule.totalDays ?? 0) - 1
        )
        let payload = ReadingsPayload(
            date: today, dateLabel: Self.dateLabel(today), rewindAvailable: base.rewindAvailable + elapsed,
            translation: base.translation, readings: selections, plan: offlinePlan,
            planRevision: base.planRevision, planStates: base.planStates, history: base.history,
            finale: base.finale, delivery: base.delivery
        )
        guard let filled = try? DownloadManager.shared.offlinePayload(from: payload, translation: base.profile.translationPreference) else { return nil }
        return Bootstrap(
            date: filled.date, dateLabel: filled.dateLabel, rewindAvailable: filled.rewindAvailable,
            translation: filled.translation, readings: filled.readings, plan: filled.plan,
            planRevision: filled.planRevision, planStates: filled.planStates, history: filled.history,
            finale: filled.finale, delivery: filled.delivery, profile: base.profile
        )
    }

    func clear() { try? FileManager.default.removeItem(at: fileURL) }

    static func date(in timeZoneID: String, now: Date = Date()) -> String {
        let formatter = DateFormatter()
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(identifier: timeZoneID) ?? TimeZone(identifier: "America/Los_Angeles")
        formatter.dateFormat = "yyyy-MM-dd"
        return formatter.string(from: now)
    }

    static func days(from start: String, to end: String) -> Int? {
        let formatter = DateFormatter()
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(secondsFromGMT: 0)
        formatter.dateFormat = "yyyy-MM-dd"
        guard let first = formatter.date(from: start), let last = formatter.date(from: end) else { return nil }
        return Calendar(identifier: .gregorian).dateComponents([.day], from: first, to: last).day
    }

    private static func dateLabel(_ date: String) -> String {
        let parser = DateFormatter()
        parser.calendar = Calendar(identifier: .gregorian)
        parser.locale = Locale(identifier: "en_US_POSIX")
        parser.timeZone = TimeZone(secondsFromGMT: 0)
        parser.dateFormat = "yyyy-MM-dd"
        guard let value = parser.date(from: date) else { return date }
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US")
        formatter.timeZone = TimeZone(secondsFromGMT: 0)
        formatter.dateFormat = "MMMM d, yyyy"
        return formatter.string(from: value)
    }
}

private struct OfflinePlan: Decodable {
    let id: String
    let kind: String
    let totalDays: Int?
    let tracks: [OfflineTrack]
}

private struct OfflineTrack: Decodable {
    let id: String
    let name: String
    let kind: String
    let legacyListId: Int?
    let entries: [[OfflineChapter]]
}

private struct OfflineChapter: Decodable {
    let bookCode: String
    let bookName: String
    let chapter: Int
}

private final class OfflinePlanCatalog {
    static let shared = OfflinePlanCatalog()
    private let plans: [OfflinePlan]

    private init() {
        guard let url = Bundle.main.url(forResource: "plan-catalog", withExtension: "json"),
              let data = try? Data(contentsOf: url),
              let decoded = try? JSONDecoder().decode([OfflinePlan].self, from: data) else {
            plans = []
            return
        }
        plans = decoded
    }

    func plan(id: String) -> OfflinePlan? { plans.first { $0.id == id } }
}
