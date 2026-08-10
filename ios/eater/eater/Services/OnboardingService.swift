import Foundation

@Observable @MainActor
final class OnboardingService {
    var hasSeenOnboarding = false
    var isLoading = true  // CRITICAL: starts TRUE to prevent flash of OnboardingView for returning users
    var error: String?

    /// Load the onboarding flag from the Worker.
    func loadOnboardingStatus(userId: String) async {
        isLoading = true
        do {
            let value = try await APIClient.get("/settings", as: OnboardingSettings.self)
            hasSeenOnboarding = value.hasSeenOnboarding ?? false
        } catch {
            // On error, default to not showing onboarding (don't block the user)
            hasSeenOnboarding = true
            print("Load onboarding error: \(error)")
            self.error = "Something went wrong. Please try again."
        }
        isLoading = false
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
        hasSeenOnboarding = false
        isLoading = true
        error = nil
    }
}

private struct OnboardingSettings: Decodable {
    let hasSeenOnboarding: Bool?
}
