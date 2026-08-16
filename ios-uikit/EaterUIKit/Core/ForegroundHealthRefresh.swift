import FirebaseAuth

@MainActor
enum ForegroundHealthRefresh {
    static func run() async {
        guard let userId = Auth.auth().currentUser?.uid else { return }
        do {
            if AppStore.shared.settings == nil {
                try await AppStore.shared.refreshSettings()
            }
            guard AppStore.shared.settings?.healthSyncEnabled == true else { return }
            if try await HealthSyncService.shared.syncIfNeeded(userId: userId) {
                try await AppStore.shared.refreshToday()
            }
        } catch {
            // Foreground refresh is best-effort. Manual Sync Now still reports errors.
        }
    }
}
