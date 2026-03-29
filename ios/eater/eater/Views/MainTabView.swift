import SwiftUI

struct MainTabView: View {
    @Environment(AuthService.self) private var auth
    @Environment(MealService.self) private var mealService
    @Environment(BurnService.self) private var burnService
    @Environment(BudgetService.self) private var budgetService

    var body: some View {
        TabView {
            Tab("Today", systemImage: "house.fill") {
                TodayView()
            }

            Tab("History", systemImage: "clock.fill") {
                HistoryView()
            }

            Tab("Settings", systemImage: "gearshape.fill") {
                SettingsView()
            }
        }
        .tint(.brand)
        .tabBarMinimizeBehavior(.onScrollDown)
        .task {
            guard let userId = auth.userId else { return }
            mealService.listenToMeals(userId: userId)
            burnService.listenToBurns(userId: userId)
            budgetService.listenToBudgets(userId: userId)
        }
    }
}

#Preview {
    MainTabView()
        .previewEnvironment()
}
