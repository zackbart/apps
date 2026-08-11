import Foundation

@Observable @MainActor
final class BurnService {
    private(set) var todayBurns: [Burn] = []
    private(set) var allBurns: [Burn] = []

    @ObservationIgnored private let gate = RefreshGate()

    /// Full download of the burn history. Skipped while the cache is fresh unless
    /// `force` is set (pull-to-refresh, post-sync reconciliation).
    func refresh(force: Bool = false) async {
        await gate.perform(force: force) { [weak self] isCurrent in
            do {
                let burns = try await APIClient.get("/burns?limit=5000", as: [Burn].self)
                guard let self, isCurrent() else { return false }
                self.replaceAll(burns)
                return true
            } catch {
                print("BurnService refresh error: \(error.localizedDescription)")
                return false
            }
        }
    }

    /// Clear cached state on sign-out / account switch.
    func reset() {
        gate.invalidate()
        replaceAll([])
    }

    func replaceAll(_ burns: [Burn]) {
        allBurns = burns
        let (start, end) = DayBoundary.todayQueryRange()
        todayBurns = burns.filter { $0.createdAt >= start && $0.createdAt < end }
    }

    var todayActivityCalories: Int {
        todayBurns.reduce(0) { $0 + $1.calories }
    }
}
