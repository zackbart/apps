import Foundation

/// Coalesces concurrent callers onto one run of the same job.
///
/// `RefreshGate` does this for remote fetches, but some work isn't an HTTP fetch —
/// HealthKit reads, for instance, are triggered from both the scene-phase handler and
/// a view's `.task`, which on launch fire within milliseconds of each other. Wrapping
/// that work here means the second caller awaits the first one's result instead of
/// starting a duplicate run.
///
/// Unlike `RefreshGate` there is no freshness window: once the job finishes, the next
/// call runs it again.
@MainActor
final class SingleFlight {
    private var inFlight: Task<Void, Never>?

    /// Runs `work`, or awaits the run already in progress.
    func run(_ work: @escaping @MainActor () async -> Void) async {
        if let inFlight {
            await inFlight.value
            return
        }

        let task = Task { @MainActor in await work() }
        inFlight = task
        await task.value
        // Identity check: a caller parked on this task may resume after a newer run
        // has already claimed the slot.
        if inFlight == task { inFlight = nil }
    }

    /// Supersede any run in progress (sign-out, disconnect).
    func cancel() {
        inFlight?.cancel()
        inFlight = nil
    }
}
