import FirebaseAuth

@MainActor
enum ForegroundHealthRefresh {
    static func run(forceHealth: Bool = false) async {
        guard AppDelegate.firebaseConfigured else { return }
        guard let userId = Auth.auth().currentUser?.uid else { return }
        if AppStore.shared.settings == nil {
            try? await AppStore.shared.refreshSettings()
        }
        if AppStore.shared.settings?.healthSyncEnabled == true {
            do {
                if forceHealth {
                    try await HealthSyncService.shared.syncNow(userId: userId)
                } else {
                    _ = try await HealthSyncService.shared.syncIfNeeded(userId: userId)
                }
            } catch {
                // Automatic Health refresh is best-effort. Sync Now still reports errors.
            }
        }
        try? await AppStore.shared.refreshToday()
    }
}
