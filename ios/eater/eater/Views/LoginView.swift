import SwiftUI
import AuthenticationServices

struct LoginView: View {
    @Environment(AuthService.self) private var auth

    var body: some View {
        VStack(spacing: 32) {
            Spacer()

            VStack(spacing: 12) {
                Image(systemName: "fork.knife.circle.fill")
                    .font(.system(size: 72))
                    .foregroundStyle(.brand)

                Text("Eater")
                    .font(.largeTitle)
                    .fontWeight(.bold)

                Text("AI-powered macro tracker")
                    .font(.body)
                    .foregroundStyle(.secondary)
            }

            Spacer()

            VStack(spacing: 12) {
                if let error = auth.error {
                    Text(error)
                        .font(.caption)
                        .foregroundStyle(.red)
                        .multilineTextAlignment(.center)
                        .padding(.horizontal)
                }

                Button {
                    Task { await auth.signInWithGoogle() }
                } label: {
                    HStack(spacing: 8) {
                        Image(systemName: "g.circle.fill")
                            .font(.title3)
                        Text("Sign in with Google")
                            .fontWeight(.medium)
                    }
                    .frame(maxWidth: .infinity)
                    .frame(height: 50)
                }
                .buttonStyle(.borderedProminent)
                .tint(.brand)

                SignInWithAppleButton(.signIn) { request in
                    let nonce = auth.prepareAppleSignIn()
                    request.requestedScopes = [.fullName, .email]
                    request.nonce = AuthService.sha256(nonce)
                } onCompletion: { result in
                    Task { await auth.handleAppleSignIn(result: result) }
                }
                .signInWithAppleButtonStyle(.black)
                .frame(height: 50)
                .clipShape(RoundedRectangle(cornerRadius: 10))
            }
            .padding(.horizontal, 32)

            Spacer()
                .frame(height: 48)
        }
    }
}

#Preview {
    LoginView()
        .environment(AuthService())
}
