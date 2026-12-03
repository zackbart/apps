import Foundation

/// Client half of the Worker's conditional-request support.
///
/// The read endpoints (`/meals`, `/meals/today`, `/settings`, `/budgets`,
/// `/daily-summaries`) answer with a weak `ETag` and `Cache-Control: private, no-cache`.
/// Holding the last body per URL lets us send `If-None-Match` and turn an unchanged
/// response into a 304 with an empty body: the query still runs on the Worker, but the
/// device skips the download and the JSON decode. The meal history alone is hundreds of
/// kilobytes that almost never changes between a foreground refresh and the next.
///
/// Memory only — authenticated payloads are never written to disk. Entries are keyed by
/// account so a second sign-in can't read the first one's rows, and `removeAll()` drops
/// everything on sign-out.
nonisolated final class ETagCache: @unchecked Sendable {
    static let shared = ETagCache()

    struct Entry {
        let etag: String
        let data: Data
    }

    private var entries: [String: Entry] = [:]
    private let lock = NSLock()

    /// Cache key for an authenticated GET. Scoped by account, not just URL.
    static func key(userId: String, url: URL) -> String {
        "\(userId)\n\(url.absoluteString)"
    }

    func entry(for key: String) -> Entry? {
        lock.lock()
        defer { lock.unlock() }
        return entries[key]
    }

    func store(_ entry: Entry, for key: String) {
        lock.lock()
        defer { lock.unlock() }
        entries[key] = entry
    }

    func removeAll() {
        lock.lock()
        defer { lock.unlock() }
        entries.removeAll()
    }
}
