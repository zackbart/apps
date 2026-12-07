import Foundation

final class OfflineStore {
    static let shared = OfflineStore()
    private let root: URL
    private let fileURL: URL
    private let decoder = JSONDecoder()
    private let encoder = JSONEncoder()
    /// The snapshot is read on the way to the first paint, and then again by
    /// every rollover check. Decoding it from disk each time is the one cost
    /// the render-first path cannot afford, so it is held once it is known.
    private let lock = NSLock()
    private var memo: Bootstrap?
    private var memoLoaded = false

    private init() {
        let root = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        try? FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        self.root = root
        fileURL = root.appending(path: "today.json")
    }

    var bootstrap: Bootstrap? {
        lock.lock(); defer { lock.unlock() }
        if memoLoaded { return memo }
        memo = (try? Data(contentsOf: fileURL)).flatMap { try? decoder.decode(Bootstrap.self, from: $0) }
        memoLoaded = true
        return memo
    }

    func save(_ bootstrap: Bootstrap) {
        lock.lock()
        memo = bootstrap
        memoLoaded = true
        lock.unlock()
        guard let data = try? encoder.encode(bootstrap) else { return }
        try? data.write(to: fileURL, options: .atomic)
    }

    /// Tomorrow, fetched while today is being read. Kept beside today.json and
    /// keyed by its own date, so a rollover has something to render at once.
    func snapshot(for date: String) -> Bootstrap? {
        guard let data = try? Data(contentsOf: dayURL(date)),
              let value = try? decoder.decode(Bootstrap.self, from: data),
              value.date == date else { return nil }
        return value
    }

    func saveSnapshot(_ bootstrap: Bootstrap) {
        guard let data = try? encoder.encode(bootstrap) else { return }
        clearSnapshots(except: bootstrap.date)
        try? data.write(to: dayURL(bootstrap.date), options: .atomic)
    }

    func makeBootstrap(_ payload: ReadingsPayload, profile: BootstrapProfile) -> Bootstrap {
        Bootstrap(
            date: payload.date, dateLabel: payload.dateLabel, rewindAvailable: payload.rewindAvailable,
            translation: payload.translation, readings: payload.readings, plan: payload.plan,
            checklist: payload.checklist,
            planRevision: payload.planRevision, planStates: payload.planStates, history: payload.history,
            finale: payload.finale, delivery: payload.delivery, profile: profile
        )
    }

    private func dayURL(_ date: String) -> URL { root.appending(path: "day-\(date).json") }

    private func clearSnapshots(except keep: String? = nil) {
        let names = (try? FileManager.default.contentsOfDirectory(atPath: root.path)) ?? []
        for name in names where name.hasPrefix("day-") && name.hasSuffix(".json") {
            if let keep, name == "day-\(keep).json" { continue }
            try? FileManager.default.removeItem(at: root.appending(path: name))
        }
    }

    /// The plan catalog is a third of a megabyte of JSON. Decoding it on the
    /// rollover path would land inline on the first paint of the new day.
    static func warmCatalog() { _ = OfflinePlanCatalog.shared }

    func currentBootstrap() -> Bootstrap? {
        guard let base = bootstrap else { return nil }
        let today = Self.date(in: base.profile.timeZone)
        guard today != base.date else { return base }
        if base.plan?.pacing == "manual" { return base }
        if let ahead = snapshot(for: today),
           ahead.profile.translationPreference == base.profile.translationPreference,
           ahead.planRevision == base.planRevision,
           ahead.plan?.id == base.plan?.id { return ahead }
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
                    position: position, reference: chapter.reference ?? "\(chapter.bookName) \(chapter.chapter)",
                    bookCode: chapter.bookCode, chapter: chapter.chapter, verses: [], audio: nil,
                    sources: chapter.sources, editionName: chapter.sources?.contains(where: { $0.edition == "web-dc" }) == true ? "World English Bible" : nil
                ))
            }
        }

        let dayPosition = plan.dayPosition + elapsed
        let finished = schedule.kind == "finite" && dayPosition >= (schedule.totalDays ?? Int.max)
        let offlinePlan = ActivePlan(
            id: plan.id, name: plan.name, shortName: plan.shortName, kind: plan.kind,
            dailyLoad: plan.dailyLoad, duration: plan.duration, shape: plan.shape, blurb: plan.blurb,
            method: plan.method, attribution: plan.attribution, source: plan.source,
            pacing: plan.pacing,
            status: finished ? "complete" : "active", startedOn: plan.startedOn,
            dayPosition: finished ? max(0, (schedule.totalDays ?? 1) - 1) : dayPosition,
            day: finished ? (schedule.totalDays ?? plan.day) : dayPosition + 1,
            totalDays: plan.totalDays, controls: plan.controls, tracks: plan.tracks,
            isFinalDay: !finished && schedule.kind == "finite" && dayPosition == (schedule.totalDays ?? 0) - 1
        )
        let payload = ReadingsPayload(
            date: today, dateLabel: Self.dateLabel(today), rewindAvailable: base.rewindAvailable + elapsed,
            translation: base.translation, readings: selections, plan: offlinePlan,
            checklist: base.checklist,
            planRevision: base.planRevision, planStates: base.planStates, history: base.history,
            finale: base.finale, delivery: base.delivery
        )
        guard let filled = try? DownloadManager.shared.offlinePayload(from: payload, translation: base.profile.translationPreference) else { return nil }
        return Bootstrap(
            date: filled.date, dateLabel: filled.dateLabel, rewindAvailable: filled.rewindAvailable,
            translation: filled.translation, readings: filled.readings, plan: filled.plan,
            checklist: filled.checklist,
            planRevision: filled.planRevision, planStates: filled.planStates, history: filled.history,
            finale: filled.finale, delivery: filled.delivery, profile: base.profile
        )
    }

    func clear() {
        lock.lock(); memo = nil; memoLoaded = false; lock.unlock()
        try? FileManager.default.removeItem(at: fileURL)
        clearSnapshots()
    }

    static func adding(days: Int, to date: String) -> String? {
        let formatter = DateFormatter()
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(secondsFromGMT: 0)
        formatter.dateFormat = "yyyy-MM-dd"
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(secondsFromGMT: 0)!
        guard let value = formatter.date(from: date),
              let moved = calendar.date(byAdding: .day, value: days, to: value) else { return nil }
        return formatter.string(from: moved)
    }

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
    let reference: String?
    let sources: [SourceSlice]?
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
