import SwiftUI
import AuthenticationServices

struct LoginView: View {
    @Environment(AuthService.self) private var auth
    @State private var isSigningIn = false
    @State private var logoVisible = false

    var body: some View {
        ZStack {
            RadialGradient(
                colors: [Color.brand.opacity(0.12), Color.clear],
                center: .top,
                startRadius: 0,
                endRadius: 500
            )
            .ignoresSafeArea()

            VStack(spacing: 32) {
                Spacer()

                VStack(spacing: 16) {
                    Image("AppLogo")
                        .resizable()
                        .scaledToFit()
                        .frame(width: 100, height: 100)
                        .clipShape(RoundedRectangle(cornerRadius: 22))

                    Text("Eater")
                        .font(.largeTitle)
                        .fontWeight(.bold)

                    Text("AI-powered macro tracker")
                        .font(.body)
                        .foregroundStyle(.secondary)
                }
                .opacity(logoVisible ? 1 : 0)
                .offset(y: logoVisible ? 0 : 20)
                .onAppear {
                    withAnimation(.easeOut(duration: 0.5)) {
                        logoVisible = true
                    }
                }

                Spacer()

                VStack(spacing: 12) {
                    if let error = auth.error {
                        Text(error)
                            .font(.caption)
                            .foregroundStyle(.error)
                            .multilineTextAlignment(.center)
                            .padding(.horizontal)
                    }

                    // Google Sign-In
                    Button {
                        guard !isSigningIn else { return }
                        isSigningIn = true
                        Task {
                            await auth.signInWithGoogle()
                            isSigningIn = false
                        }
                    } label: {
                        HStack(spacing: 10) {
                            Image("GoogleLogo")
                                .resizable()
                                .scaledToFit()
                                .frame(width: 20, height: 20)
                            Text("Sign in with Google")
                                .font(.body)
                                .fontWeight(.medium)
                                .foregroundStyle(.primary.opacity(0.8))
                        }
                        .frame(maxWidth: .infinity)
                        .frame(height: 50)
                        .background(.background, in: RoundedRectangle(cornerRadius: 12))
                        .overlay(
                            RoundedRectangle(cornerRadius: 12)
                                .strokeBorder(.primary.opacity(0.15), lineWidth: 1)
                        )
                    }
                    .buttonStyle(.plain)
                    .disabled(isSigningIn)

                    // Apple Sign-In
                    SignInWithAppleButton(.signIn) { request in
                        let nonce = auth.prepareAppleSignIn()
                        request.requestedScopes = [.fullName, .email]
                        request.nonce = AuthService.sha256(nonce)
                    } onCompletion: { result in
                        guard !isSigningIn else { return }
                        isSigningIn = true
                        Task {
                            await auth.handleAppleSignIn(result: result)
                            isSigningIn = false
                        }
                    }
                    .signInWithAppleButtonStyle(.black)
                    .frame(height: 50)
                    .disabled(isSigningIn)
                    .allowsHitTesting(!isSigningIn)
                }
                .padding(.horizontal, 32)
                .overlay {
                    if isSigningIn {
                        RoundedRectangle(cornerRadius: 12)
                            .fill(.background.opacity(0.6))
                            .overlay {
                                ProgressView()
                                    .tint(.brand)
                            }
                            .animation(.easeInOut(duration: 0.2), value: isSigningIn)
                    }
                }

                Spacer()
                    .frame(height: 32)
            }
        }
    }
}

#Preview {
    LoginView()
        .environment(AuthService.preview)
}
