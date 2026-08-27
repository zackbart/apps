import Foundation

/// Desired-state writes survive a terminated or offline app. The endpoint is
/// idempotent, so replaying the last choice for a row is safe; a newer tap on
/// the same row replaces the older pending choice before it is sent.
@MainActor
final class ChecklistSyncStore {
    static let shared = ChecklistSyncStore()

    private let defaults = UserDefaults.standard
    private let storageKey = "pendingChecklistChecks.v1"
    private var items: [PendingChecklistCheck]
    private var flushing = false

    private init() {
        if let data = defaults.data(forKey: storageKey),
           let decoded = try? JSONDecoder().decode([PendingChecklistCheck].self, from: data) {
            items = decoded
        } else {
            items = []
        }
    }

    func enqueue(_ item: PendingChecklistCheck) {
        items.removeAll { $0.planId == item.planId && $0.set == item.set && $0.key == item.key }
        items.append(item)
        persist()
    }

    func projected(_ state: ChecklistState, planID: String) -> ChecklistState {
        var checked = state.checked
        for item in items where item.planId == planID && item.set == state.set {
            checked.removeAll { $0 == item.key }
            if item.checked { checked.append(item.key) }
        }
        return ChecklistState(
            pacing: state.pacing, set: state.set, checked: checked,
            canAdvance: checked.count == 10
        )
    }

    func hasPending(planID: String, set: Int) -> Bool {
        items.contains { $0.planId == planID && $0.set == set }
    }

    @discardableResult
    func flush() async throws -> ChecklistState? {
        guard !flushing else { return nil }
        flushing = true
        defer { flushing = false }
        var latest: ChecklistState?
        while let item = items.first {
            do {
                let response = try await APIClient.shared.saveChecklistCheck(item)
                latest = response.checklist
                if items.first == item { items.removeFirst() }
                persist()
            } catch {
                if case APIError.conflict = error {
                    items.removeAll { $0.planId == item.planId && $0.set == item.set }
                    persist()
                }
                throw error
            }
        }
        return latest
    }

    private func persist() {
        if items.isEmpty {
            defaults.removeObject(forKey: storageKey)
        } else if let data = try? JSONEncoder().encode(items) {
            defaults.set(data, forKey: storageKey)
        }
    }
}
