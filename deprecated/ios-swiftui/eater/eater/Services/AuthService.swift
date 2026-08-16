import Foundation
import FirebaseAuth
import GoogleSignIn
import GoogleSignInSwift
import AuthenticationServices
import CryptoKit

@Observable @MainActor
final class AuthService {
    var user: User?
    var isLoading = true
    var error: String?

    /// Stores the unhashed nonce for the current Apple Sign-In flow
    var currentNonce: String?

    @ObservationIgnored private var authStateHandle: AuthStateDidChangeListenerHandle?

    init() {
        authStateHandle = Auth.auth().addStateDidChangeListener { [weak self] _, user in
            Task { @MainActor in
                self?.user = user
                self?.isLoading = false
            }
        }

        #if DEBUG
        if let customToken = ProcessInfo.processInfo.environment["EATER_TEST_FIREBASE_CUSTOM_TOKEN"],
           !customToken.isEmpty {
            Task {
                do {
                    _ = try await Auth.auth().signIn(withCustomToken: customToken)
                } catch {
                    self.error = "Test sign-in failed: \(error.localizedDescription)"
                    self.isLoading = false
                }
            }
        }
        #endif
    }

    deinit {
        if let handle = authStateHandle {
            Auth.auth().removeStateDidChangeListener(handle)
        }
    }

    var isSignedIn: Bool { user != nil }
    var userId: String? { user?.uid }
    var displayName: String { user?.displayName ?? "User" }
    var email: String { user?.email ?? "" }
    var photoURL: URL? { user?.photoURL }

    /// Get a fresh Firebase ID token for API calls
    func getIDToken() async throws -> String {
        guard let user else { throw AuthError.notSignedIn }
        return try await user.getIDToken()
    }

    // MARK: - Google Sign-In

    func signInWithGoogle() async {
        error = nil
        guard let windowScene = UIApplication.shared.connectedScenes.first as? UIWindowScene,
              let rootViewController = windowScene.windows.first?.rootViewController else {
            error = "Cannot find root view controller"
            return
        }

        do {
            let result = try await GIDSignIn.sharedInstance.signIn(withPresenting: rootViewController)
            guard let idToken = result.user.idToken?.tokenString else {
                error = "Missing Google ID token"
                return
            }
            let credential = GoogleAuthProvider.credential(
                withIDToken: idToken,
                accessToken: result.user.accessToken.tokenString
            )
            try await Auth.auth().signIn(with: credential)
        } catch {
            print("Google sign-in error: \(error)")
            self.error = "Unable to sign in. Please try again."
        }
    }

    // MARK: - Apple Sign-In

    /// Generate a cryptographic nonce for Apple Sign-In.
    /// Must be called before starting the sign-in flow, and the SHA256 hash
    /// passed to the ASAuthorizationAppleIDRequest.
    func prepareAppleSignIn() -> String {
        let nonce = randomNonceString()
        currentNonce = nonce
        return nonce
    }

    func handleAppleSignIn(result: Result<ASAuthorization, Error>) async {
        error = nil
        switch result {
        case .success(let authorization):
            guard let appleCredential = authorization.credential as? ASAuthorizationAppleIDCredential,
                  let identityToken = appleCredential.identityToken,
                  let tokenString = String(data: identityToken, encoding: .utf8) else {
                error = "Invalid Apple credential"
                return
            }

            guard let nonce = currentNonce else {
                error = "Invalid state: no nonce found"
                return
            }

            let credential = OAuthProvider.appleCredential(
                withIDToken: tokenString,
                rawNonce: nonce,
                fullName: appleCredential.fullName
            )

            do {
                try await Auth.auth().signIn(with: credential)
            } catch {
                print("Apple sign-in error: \(error)")
                self.error = "Unable to sign in. Please try again."
            }

        case .failure(let error):
            if (error as NSError).code != ASAuthorizationError.canceled.rawValue {
                print("Apple sign-in error: \(error)")
                self.error = "Unable to sign in. Please try again."
            }
        }
    }

    // MARK: - Sign Out

    func signOut() {
        do {
            try Auth.auth().signOut()
            GIDSignIn.sharedInstance.signOut()
        } catch {
            print("Sign out error: \(error)")
            self.error = "Unable to sign out. Please try again."
        }
    }

    // MARK: - Nonce Helpers

    nonisolated private func randomNonceString(length: Int = 32) -> String {
        precondition(length > 0)
        var randomBytes = [UInt8](repeating: 0, count: length)
        let errorCode = SecRandomCopyBytes(kSecRandomDefault, randomBytes.count, &randomBytes)
        if errorCode != errSecSuccess {
            fatalError("Unable to generate nonce. SecRandomCopyBytes failed with OSStatus \(errorCode)")
        }
        let charset: [Character] = Array("0123456789ABCDEFGHIJKLMNOPQRSTUVXYZabcdefghijklmnopqrstuvwxyz-._")
        return String(randomBytes.map { charset[Int($0) % charset.count] })
    }

    nonisolated static func sha256(_ input: String) -> String {
        let inputData = Data(input.utf8)
        let hashed = SHA256.hash(data: inputData)
        return hashed.compactMap { String(format: "%02x", $0) }.joined()
    }
}

enum AuthError: LocalizedError {
    case notSignedIn

    var errorDescription: String? {
        switch self {
        case .notSignedIn: return "Not signed in"
        }
    }
}
