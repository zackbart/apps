import Foundation
import FirebaseFirestore

@Observable @MainActor
final class OnboardingService {
    var hasSeenOnboarding = false
    var isLoading = true  // CRITICAL: starts TRUE to prevent flash of OnboardingView for returning users
    var error: String?

    private var db: Firestore { Firestore.firestore() }

    /// Load the onboarding flag from Firestore user_settings/{userId}
    func loadOnboardingStatus(userId: String) async {
        isLoading = true
        do {
            let doc = try await db.collection("user_settings").document(userId).getDocument()
            if doc.exists, let data = doc.data() {
                hasSeenOnboarding = (data["hasSeenOnboarding"] as? Bool) ?? false
            } else {
                hasSeenOnboarding = false
            }
        } catch {
            // On error, default to not showing onboarding (don't block the user)
            hasSeenOnboarding = true
            print("Load onboarding error: \(error)")
            self.error = "Something went wrong. Please try again."
        }
        isLoading = false
    }

    /// Mark onboarding as complete in Firestore
    func markOnboardingComplete(userId: String) async {
        // Set optimistically first so the UI transitions immediately
        hasSeenOnboarding = true
        do {
            try await db.collection("user_settings").document(userId).setData([
                "hasSeenOnboarding": true,
            ], merge: true)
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
