import UIKit

final class MainTabBarController: UITabBarController {
    override func viewDidLoad() {
        super.viewDidLoad()
        viewControllers = [
            navigation(TodayViewController(), title: "Today", symbol: "house.fill"),
            navigation(HistoryViewController(), title: "Meals", symbol: "fork.knife"),
            navigation(SettingsViewController(), title: "Settings", symbol: "gearshape.fill"),
        ]
        Task {
            try? await AppStore.shared.refreshAll()
            await ForegroundHealthRefresh.run()
        }
    }

    private func navigation(_ root: UIViewController, title: String, symbol: String) -> UINavigationController {
        let navigation = UINavigationController(rootViewController: root)
        navigation.navigationBar.prefersLargeTitles = false
        root.navigationItem.largeTitleDisplayMode = .never
        navigation.tabBarItem = UITabBarItem(title: title, image: UIImage(systemName: symbol), selectedImage: nil)
        return navigation
    }
}
