import UIKit

final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }
        if ProcessInfo.processInfo.arguments.contains("-UITestSkipOnboarding") {
            UserDefaults.standard.set(true, forKey: "onboardingAnswered")
        }
        // The reading is asked for before there is anything to put it in, and
        // the plan catalog is warmed off to the side so a rollover never pays
        // for its decode on the way to the first paint.
        APIClient.shared.startEarlyBootstrap()
        Task.detached(priority: .utility) { OfflineStore.warmCatalog() }

        let window = UIWindow(windowScene: windowScene)
        // The saved surface has to be on the window before it is shown, or a
        // sepia or night reader gets a frame of white.
        let surface = Theme.surface
        window.overrideUserInterfaceStyle = surface == .night ? .dark : (surface == .paper || surface == .sepia ? .light : .unspecified)
        window.traitOverrides.surfaceOverride = surface == .system ? nil : surface
        window.tintColor = Theme.ink
        let initialURL = connectionOptions.urlContexts.first?.url
            ?? connectionOptions.userActivities.first?.webpageURL
        let root = AppContainerViewController(initialURL: initialURL)
        window.rootViewController = root
        window.makeKeyAndVisible()
        self.window = window

        if let tabIndex = ProcessInfo.processInfo.arguments.firstIndex(of: "-UITestTab"),
           ProcessInfo.processInfo.arguments.indices.contains(tabIndex + 1) {
            switch ProcessInfo.processInfo.arguments[tabIndex + 1] {
            case "about": root.show(.about)
            case "preferences": root.show(.preferences)
            default: break
            }
        }

    }

    func sceneDidBecomeActive(_ scene: UIScene) {
        (window?.rootViewController as? AppContainerViewController)?.refreshForActivation()
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        (window?.rootViewController as? AppContainerViewController)?.handle(activity: userActivity)
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        guard let url = URLContexts.first?.url else { return }
        (window?.rootViewController as? AppContainerViewController)?.handle(url: url)
    }
}
