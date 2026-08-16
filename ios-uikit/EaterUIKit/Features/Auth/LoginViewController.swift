import UIKit
import AuthenticationServices

final class LoginViewController: UIViewController {
    private let errorLabel = UILabel.eater(size: 14, weight: .medium, color: EaterTheme.coral)
    private let googleButton = UIButton(type: .system)
#if DEBUG
    private let anonymousButton = UIButton(type: .system)
#endif

    override func viewDidLoad() {
        super.viewDidLoad()
        AuthService.shared.onError = { [weak self] message in self?.errorLabel.text = message }
        let background = WarmBackgroundView()
        view.addSubview(background)
        background.pinEdges(to: view)

        let mark = UIView()
        mark.backgroundColor = EaterTheme.forest
        mark.layer.cornerRadius = 24
        mark.layer.cornerCurve = .continuous
        let leaf = UIImageView(image: UIImage(systemName: "leaf.fill"))
        leaf.tintColor = .white
        leaf.contentMode = .scaleAspectFit
        mark.addSubview(leaf)
        leaf.pinEdges(to: mark, insets: UIEdgeInsets(top: 20, left: 20, bottom: 20, right: 20))
        mark.widthAnchor.constraint(equalToConstant: 88).isActive = true
        mark.heightAnchor.constraint(equalToConstant: 88).isActive = true
        let markContainer = UIView()
        markContainer.addSubview(mark)
        mark.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            mark.centerXAnchor.constraint(equalTo: markContainer.centerXAnchor),
            mark.topAnchor.constraint(equalTo: markContainer.topAnchor),
            mark.bottomAnchor.constraint(equalTo: markContainer.bottomAnchor),
        ])

        let title = UILabel.eater(text: "Eat well.\nKnow enough.", size: 38, weight: .heavy)
        title.textAlignment = .center
        let subtitle = UILabel.eater(
            text: "A calm food log that turns a photo or a few words into useful nutrition.",
            size: 17,
            color: EaterTheme.secondary
        )
        subtitle.textAlignment = .center

        googleButton.configuration = .eaterPrimary("Continue with Google", image: UIImage(systemName: "g.circle.fill"))
        googleButton.addTarget(self, action: #selector(signInGoogle), for: .touchUpInside)
        let appleButton = ASAuthorizationAppleIDButton(type: .continue, style: .black)
        appleButton.cornerRadius = 22
        appleButton.heightAnchor.constraint(equalToConstant: 52).isActive = true
        appleButton.addTarget(self, action: #selector(signInApple), for: .touchUpInside)
        googleButton.heightAnchor.constraint(equalToConstant: 52).isActive = true
        errorLabel.textAlignment = .center

        var content: [UIView] = [markContainer, title, subtitle, googleButton, appleButton]
#if DEBUG
        var anonymousConfig = UIButton.Configuration.gray()
        anonymousConfig.title = "Debug: Explore anonymously"
        anonymousConfig.image = UIImage(systemName: "person.crop.circle.badge.plus")
        anonymousConfig.imagePadding = 8
        anonymousConfig.baseForegroundColor = EaterTheme.forest
        anonymousConfig.background.backgroundColor = EaterTheme.muted.withAlphaComponent(0.8)
        anonymousConfig.cornerStyle = .capsule
        anonymousConfig.contentInsets = NSDirectionalEdgeInsets(top: 12, leading: 18, bottom: 12, trailing: 18)
        anonymousButton.configuration = anonymousConfig
        anonymousButton.heightAnchor.constraint(equalToConstant: 48).isActive = true
        anonymousButton.accessibilityIdentifier = "debugAnonymousSignInButton"
        anonymousButton.addTarget(self, action: #selector(signInAnonymously), for: .touchUpInside)
        content.append(anonymousButton)
#endif
        content.append(errorLabel)

        let stack = UIStackView(arrangedSubviews: content)
        stack.axis = .vertical
        stack.alignment = .fill
        stack.spacing = 14
        stack.setCustomSpacing(28, after: subtitle)
        view.addSubview(stack)
        stack.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            stack.centerYAnchor.constraint(equalTo: view.centerYAnchor),
            stack.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: 28),
            stack.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -28),
        ])
    }

    @objc private func signInGoogle() {
        errorLabel.text = nil
        googleButton.isEnabled = false
        Task {
            defer { googleButton.isEnabled = true }
            do { try await AuthService.shared.signInWithGoogle(from: self) }
            catch { errorLabel.text = error.localizedDescription }
        }
    }

    @objc private func signInApple() {
        AuthService.shared.startAppleSignIn(from: view.window)
    }

#if DEBUG
    @objc private func signInAnonymously() {
        errorLabel.text = nil
        anonymousButton.isEnabled = false
        Task {
            defer { anonymousButton.isEnabled = true }
            do { try await AuthService.shared.signInAnonymously() }
            catch { errorLabel.text = error.localizedDescription }
        }
    }
#endif
}
