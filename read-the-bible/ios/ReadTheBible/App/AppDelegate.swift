import UIKit
import UserNotifications

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
    func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
    ) -> Bool {
        // The delegate has to be in place before the app finishes launching, or
        // a notification that arrives while the reader is looking at the app is
        // filed away silently — which is exactly what a test notification does.
        UNUserNotificationCenter.current().delegate = self
        Analytics.start()
        return true
    }

    func application(
        _ application: UIApplication,
        configurationForConnecting connectingSceneSession: UISceneSession,
        options: UIScene.ConnectionOptions
    ) -> UISceneConfiguration {
        UISceneConfiguration(name: "Default Configuration", sessionRole: connectingSceneSession.role)
    }
}

extension AppDelegate: UNUserNotificationCenterDelegate {
    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
    ) {
        completionHandler([.banner, .list, .sound])
    }

    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse,
        withCompletionHandler completionHandler: @escaping () -> Void
    ) {
        let identifier = response.notification.request.identifier
        DispatchQueue.main.async {
            // The reminder is a summons to the reading, so it lands on Today.
            // On a cold launch there is no container yet and none is needed:
            // the app opens on Today by itself.
            if identifier == "daily-reading" {
                UIApplication.shared.connectedScenes
                    .compactMap { ($0.delegate as? SceneDelegate)?.window?.rootViewController as? AppContainerViewController }
                    .first?
                    .show(.today)
            }
            completionHandler()
        }
    }
}
