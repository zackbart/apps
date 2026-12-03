import Foundation

@Observable @MainActor
final class NavigationState {
    var selectedTab: String = "today"
}
