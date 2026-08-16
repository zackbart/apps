import SwiftUI

struct MainTabView: View {
    @Environment(AuthService.self) private var auth
    @Environment(MealService.self) private var mealService
    @Environment(BurnService.self) private var burnService
    @Environment(BudgetService.self) private var budgetService
    @Environment(StepsService.self) private var stepsService
    @Environment(MacroGoalsService.self) private var macroGoals
    @Environment(NavigationState.self) private var navigationState
    @Environment(\.scenePhase) private var scenePhase

    /// Which account the cached service state belongs to, so a different user never
    /// reads the previous one's cache.
    @State private var loadedUserId: String?

    var body: some View {
        @Bindable var nav = navigationState
        TabView(selection: $nav.selectedTab) {
            Tab("Today", systemImage: "house.fill", value: "today") {
                TodayView()
            }

            Tab("Meals", systemImage: "fork.knife", value: "history") {
                HistoryView()
            }

            Tab("Settings", systemImage: "gearshape.fill", value: "settings") {
                SettingsView()
            }
        }
        .tint(.brand)
        .tabBarMinimizeBehavior(.onScrollDown)
        // Data loads on sign-in, on foreground (when stale), on pull-to-refresh, and
        // after mutations — there is no background polling loop.
        .task(id: auth.userId) {
            guard let userId = auth.userId else { return }
            // Drop whatever the previous session cached before loading this one, so a
            // stale response or another account's rows can never be shown.
            if loadedUserId != userId {
                resetCaches()
                loadedUserId = userId
            }
            await loadAll(force: true)
        }
        .onChange(of: scenePhase) { _, newPhase in
            // Foregrounding refetches only what has gone stale (see RefreshGate).
            guard newPhase == .active, auth.userId != nil else { return }
            Task { await loadAll(force: false) }
        }
    }

    private func loadAll(force: Bool) async {
        async let meals: Void = mealService.refreshMeals(force: force)
        async let burns: Void = burnService.refresh(force: force)
        async let budgets: Void = budgetService.refresh(force: force)
        _ = await (meals, burns, budgets)
    }

    private func resetCaches() {
        APIClient.clearCache()
        mealService.reset()
        burnService.reset()
        budgetService.reset()
        stepsService.reset()
        macroGoals.reset()
    }
}

#Preview {
    MainTabView()
        .previewEnvironment()
}
