import Foundation

/// Coordinates a service's remote fetch. Three jobs:
///
/// - **Freshness** — a non-forced refresh inside the window is a no-op, so opening a
///   tab twice in a minute doesn't re-download the same rows. `force` (pull-to-refresh,
///   post-mutation reconciliation) always hits the network.
/// - **Single flight** — concurrent callers await the one in-flight fetch instead of
///   firing duplicate requests.
/// - **Generation guard** — `invalidate()` (sign-out, account switch) supersedes any
///   in-flight fetch, so a late response can't overwrite newer state or leak the
///   previous account's data into the new session.
@MainActor
final class RefreshGate {
    /// Cached data older than this is refetched on a non-forced refresh.
    nonisolated static let defaultWindow: TimeInterval = 300

    private let window: TimeInterval
    private var inFlight: Task<Void, Never>?
    private var lastSuccess: Date?
    private var generation = 0

    init(window: TimeInterval = RefreshGate.defaultWindow) {
        self.window = window
    }

    var isFresh: Bool {
        guard let lastSuccess else { return false }
        return Date().timeIntervalSince(lastSuccess) < window
    }

    /// Drop the freshness stamp and supersede any in-flight fetch.
    func invalidate() {
        generation &+= 1
        inFlight?.cancel()
        inFlight = nil
        lastSuccess = nil
    }

    /// Mark the cache stale so the next non-forced refresh goes to the network,
    /// without disturbing an in-flight fetch.
    func markStale() {
        lastSuccess = nil
    }

    /// Runs `work` unless the cache is still fresh or a fetch is already in flight.
    ///
    /// `work` gets an `isCurrent()` probe — false once this fetch has been superseded,
    /// so the caller can drop a stale response — and returns true when it applied a
    /// successful result (which restamps the freshness window).
    func perform(
        force: Bool = false,
        _ work: @escaping @MainActor (_ isCurrent: @MainActor () -> Bool) async -> Bool
    ) async {
        // Coalesce with a fetch already running — but only for a non-forced caller. A
        // forced refresh is triggered by something that invalidated whatever that fetch
        // is returning (a day rollover, a mutation), so it waits its turn and then runs
        // its own instead of adopting a result from before the event.
        while let current = inFlight {
            await current.value
            if !force { return }
            // A newer fetch claimed the slot while we waited; wait for that one too.
            if inFlight == nil || inFlight == current { break }
        }
        if !force && isFresh { return }

        let startGeneration = generation
        let isCurrent: @MainActor () -> Bool = { [weak self] in
            guard let self else { return false }
            return self.generation == startGeneration
        }

        let task = Task { @MainActor [weak self] in
            let applied = await work(isCurrent)
            guard let self, isCurrent() else { return }
            if applied { self.lastSuccess = Date() }
        }
        inFlight = task
        await task.value
        // Identity check: a caller that was parked on this task may resume after a
        // newer fetch has already claimed the slot.
        if inFlight == task { inFlight = nil }
    }
}
