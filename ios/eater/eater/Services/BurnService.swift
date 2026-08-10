import Foundation

@Observable @MainActor
final class BurnService {
    var todayBurns: [Burn] = []
    var allBurns: [Burn] = []

    private var refreshTask: Task<Void, Never>?

    func listenToBurns(userId: String) {
        refreshTask?.cancel()
        refreshTask = Task { [weak self] in
            while !Task.isCancelled {
                await self?.refresh()
                try? await Task.sleep(for: .seconds(30))
            }
        }
    }

    func stopListening() {
        refreshTask?.cancel()
        refreshTask = nil
    }

    func refresh() async {
        do {
            allBurns = try await APIClient.get("/burns?limit=5000", as: [Burn].self)
            updateTodayBurns()
        } catch {
            print("BurnService refresh error: \(error.localizedDescription)")
        }
    }

    private func updateTodayBurns() {
        let (start, end) = DayBoundary.todayQueryRange()
        todayBurns = allBurns.filter { burn in
            burn.createdAt >= start && burn.createdAt < end
        }
    }

    var todayActivityCalories: Int {
        todayBurns.reduce(0) { $0 + $1.calories }
    }
}
