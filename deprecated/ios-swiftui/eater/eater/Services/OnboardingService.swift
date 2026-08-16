import Foundation

@Observable @MainActor
final class OnboardingService {
    var hasSeenOnboarding = false
    var isLoading = true  // CRITICAL: starts TRUE to prevent flash of OnboardingView for returning users
    var error: String?

    @ObservationIgnored private let gate = RefreshGate()

    /// Load the onboarding flag from the Worker. Skipped while the cached flag is
    /// fresh — the value only changes when this app writes it.
    func loadOnboardingStatus(userId: String, force: Bool = false) async {
        await gate.perform(force: force) { [weak self] isCurrent in
            self?.isLoading = true
            defer { self?.isLoading = false }
            do {
                let value = try await APIClient.get("/settings", as: OnboardingSettings.self)
                guard let self, isCurrent() else { return false }
                self.hasSeenOnboarding = value.hasSeenOnboarding ?? false
                return true
            } catch {
                guard let self, isCurrent() else { return false }
                // On error, default to not showing onboarding (don't block the user)
                self.hasSeenOnboarding = true
                print("Load onboarding error: \(error)")
                self.error = "Something went wrong. Please try again."
                return false
            }
        }
    }

    /// Mark onboarding as complete through the Worker.
    func markOnboardingComplete(userId: String) async {
        // Set optimistically first so the UI transitions immediately
        hasSeenOnboarding = true
        do {
            let _: OnboardingSettings = try await APIClient.sendJSON("/settings", method: "PATCH", body: ["hasSeenOnboarding": true], as: OnboardingSettings.self)
        } catch {
            // Write failed, but we've already set the flag optimistically.
            // Worst case: onboarding re-shows on next launch. Acceptable UX.
            print("Mark onboarding complete error: \(error)")
            self.error = "Something went wrong. Please try again."
        }
    }

    /// Reset state when user signs out
    func reset() {
        gate.invalidate()
        hasSeenOnboarding = false
        isLoading = true
        error = nil
    }
}

private struct OnboardingSettings: Decodable {
    let hasSeenOnboarding: Bool?
}
