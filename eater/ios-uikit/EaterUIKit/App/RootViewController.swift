import UIKit
import FirebaseAuth

final class RootViewController: UIViewController {
    private var current: UIViewController?
    private var routedUserId: String?

    override var preferredStatusBarStyle: UIStatusBarStyle { .darkContent }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = EaterTheme.cream
        guard AppDelegate.firebaseConfigured else {
            show(ConfigurationViewController())
            return
        }
        AuthService.shared.onChange = { [weak self] user in self?.route(user: user) }
        route(user: AuthService.shared.user)
    }

    private func route(user: User?) {
        if user == nil || user?.uid != routedUserId {
            HealthSyncService.shared.cancelSync()
            AppStore.shared.clear()
        }
        routedUserId = user?.uid
        let next: UIViewController = user == nil ? LoginViewController() : MainTabBarController()
        show(next)
    }

    private func show(_ controller: UIViewController) {
        guard type(of: current) != type(of: controller) else { return }
        current?.willMove(toParent: nil)
        current?.view.removeFromSuperview()
        current?.removeFromParent()

        addChild(controller)
        view.addSubview(controller.view)
        controller.view.pinEdges(to: view)
        controller.didMove(toParent: self)
        current = controller
        UIView.transition(with: view, duration: 0.28, options: [.transitionCrossDissolve, .allowAnimatedContent]) {}
    }
}
private final class ConfigurationViewController: UIViewController {
    override func viewDidLoad() {
        super.viewDidLoad()
        let background = WarmBackgroundView()
        view.addSubview(background)
        background.pinEdges(to: view)

        let icon = UIImageView(image: UIImage(systemName: "leaf.fill"))
        icon.tintColor = EaterTheme.forest
        icon.contentMode = .scaleAspectFit
        icon.widthAnchor.constraint(equalToConstant: 64).isActive = true
        icon.heightAnchor.constraint(equalToConstant: 64).isActive = true
        let title = UILabel.eater(text: "One setup step", size: 28, weight: .heavy)
        title.textAlignment = .center
        let message = UILabel.eater(
            text: "Copy GoogleService-Info.plist into ios-uikit/EaterUIKit/Resources, then rebuild the app.",
            size: 16,
            color: EaterTheme.secondary
        )
        message.textAlignment = .center
        let stack = UIStackView(arrangedSubviews: [icon, title, message])
        stack.axis = .vertical
        stack.spacing = 18
        stack.alignment = .center
        view.addSubview(stack)
        stack.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            stack.centerYAnchor.constraint(equalTo: view.centerYAnchor),
            stack.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 32),
            stack.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -32),
        ])
    }
}
