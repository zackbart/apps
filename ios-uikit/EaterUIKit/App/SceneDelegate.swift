import UIKit
import GoogleSignIn

final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }
        let window = UIWindow(windowScene: windowScene)
        window.tintColor = EaterTheme.forest
        window.rootViewController = RootViewController()
        window.makeKeyAndVisible()
        self.window = window
        let center = NotificationCenter.default
        for name in [Notification.Name.NSCalendarDayChanged, UIApplication.significantTimeChangeNotification] {
            center.addObserver(self, selector: #selector(dayChanged), name: name, object: nil)
        }
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        guard let url = URLContexts.first?.url else { return }
        GIDSignIn.sharedInstance.handle(url)
    }

    func sceneDidBecomeActive(_ scene: UIScene) {
        Task { await ForegroundHealthRefresh.run() }
    }

    func sceneDidEnterBackground(_ scene: UIScene) {
        BackgroundRefreshManager.scheduleRefresh()
    }

    @objc private func dayChanged() {
        Task { @MainActor in await ForegroundHealthRefresh.run(forceHealth: true) }
    }
}
