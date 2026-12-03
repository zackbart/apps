import UIKit
import AuthenticationServices
import CryptoKit
import FirebaseAuth
import GoogleSignIn

@MainActor
final class AuthService: NSObject {
    static let shared = AuthService()

    var onChange: ((User?) -> Void)?
    var onError: ((String) -> Void)?
    private var authHandle: AuthStateDidChangeListenerHandle?
    private var nonce: String?
    private weak var presentationWindow: UIWindow?

    private override init() {
        super.init()
        authHandle = Auth.auth().addStateDidChangeListener { [weak self] _, user in
            Task { @MainActor in self?.onChange?(user) }
        }
    }

    var user: User? { Auth.auth().currentUser }

    func signInWithGoogle(from presenter: UIViewController) async throws {
        let result = try await GIDSignIn.sharedInstance.signIn(withPresenting: presenter)
        guard let idToken = result.user.idToken?.tokenString else { throw AuthFailure.missingGoogleToken }
        let credential = GoogleAuthProvider.credential(
            withIDToken: idToken,
            accessToken: result.user.accessToken.tokenString
        )
        _ = try await Auth.auth().signIn(with: credential)
    }

#if DEBUG
    func signInAnonymously() async throws {
        _ = try await Auth.auth().signInAnonymously()
    }
#endif

    func startAppleSignIn(from window: UIWindow?) {
        guard let window else {
            onError?("Apple sign-in cannot open right now. Try again.")
            return
        }
        presentationWindow = window
        let rawNonce = Self.randomNonce()
        nonce = rawNonce
        let request = ASAuthorizationAppleIDProvider().createRequest()
        request.requestedScopes = [.fullName, .email]
        request.nonce = Self.sha256(rawNonce)
        let controller = ASAuthorizationController(authorizationRequests: [request])
        controller.delegate = self
        controller.presentationContextProvider = self
        controller.performRequests()
    }

    func signOut() throws {
        let userId = Auth.auth().currentUser?.uid
        try Auth.auth().signOut()
        GIDSignIn.sharedInstance.signOut()
        if let userId { HealthSyncService.shared.clearLastSync(userId: userId) }
        AppStore.shared.clear()
    }

    private static func sha256(_ input: String) -> String {
        SHA256.hash(data: Data(input.utf8)).map { String(format: "%02x", $0) }.joined()
    }

    private static func randomNonce(length: Int = 32) -> String {
        let characters = Array("0123456789ABCDEFGHIJKLMNOPQRSTUVXYZabcdefghijklmnopqrstuvwxyz-._")
        var result = ""
        var remaining = length
        while remaining > 0 {
            var bytes = [UInt8](repeating: 0, count: 16)
            guard SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes) == errSecSuccess else { fatalError("Nonce generation failed") }
            for byte in bytes where remaining > 0 {
                if byte < characters.count {
                    result.append(characters[Int(byte)])
                    remaining -= 1
                }
            }
        }
        return result
    }
}

extension AuthService: ASAuthorizationControllerDelegate, ASAuthorizationControllerPresentationContextProviding {
    nonisolated func presentationAnchor(for controller: ASAuthorizationController) -> ASPresentationAnchor {
        MainActor.assumeIsolated { presentationWindow ?? UIWindow() }
    }

    nonisolated func authorizationController(controller: ASAuthorizationController, didCompleteWithAuthorization authorization: ASAuthorization) {
        Task { @MainActor in
            guard let credential = authorization.credential as? ASAuthorizationAppleIDCredential,
                  let tokenData = credential.identityToken,
                  let token = String(data: tokenData, encoding: .utf8),
                  let nonce else {
                self.onError?("Apple did not return a valid sign-in credential.")
                return
            }
            let firebaseCredential = OAuthProvider.appleCredential(
                withIDToken: token,
                rawNonce: nonce,
                fullName: credential.fullName
            )
            do {
                _ = try await Auth.auth().signIn(with: firebaseCredential)
            } catch {
                self.onError?("Apple sign-in failed. Try again.")
            }
            self.nonce = nil
        }
    }

    nonisolated func authorizationController(controller: ASAuthorizationController, didCompleteWithError error: Error) {
        Task { @MainActor in
            self.nonce = nil
            if (error as NSError).code != ASAuthorizationError.canceled.rawValue {
                self.onError?("Apple sign-in failed. Try again.")
            }
        }
    }
}

enum AuthFailure: LocalizedError {
    case missingGoogleToken
    var errorDescription: String? { "Google did not return a sign-in token." }
}
