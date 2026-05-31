import SwiftUI

struct MainTabView: View {
    @Environment(AuthService.self) private var auth
    @Environment(MealService.self) private var mealService
    @Environment(BurnService.self) private var burnService
    @Environment(BudgetService.self) private var budgetService
    @Environment(ChallengeService.self) private var challengeService
    @Environment(CrewService.self) private var crewService
    @Environment(PlannedWorkoutService.self) private var plannedWorkoutService
    @Environment(StrengthSessionService.self) private var strengthSessionService
    @Environment(NavigationState.self) private var navigationState

    var body: some View {
        @Bindable var nav = navigationState
        TabView(selection: $nav.selectedTab) {
            Tab("Today", systemImage: "house.fill", value: "today") {
                TodayView()
            }

            Tab("Meals", systemImage: "fork.knife", value: "history") {
                HistoryView()
            }

            Tab("Workouts", systemImage: "figure.run", value: "workouts") {
                WorkoutsView()
            }

            Tab("Crew", systemImage: "person.2.fill", value: "crew") {
                CrewView()
            }

            Tab("Settings", systemImage: "gearshape.fill", value: "settings") {
                SettingsView()
            }
        }
        .tint(.brand)
        .tabBarMinimizeBehavior(.onScrollDown)
        .task(id: auth.userId) {
            guard let userId = auth.userId else { return }
            mealService.listenToMeals(userId: userId)
            burnService.listenToBurns(userId: userId)
            budgetService.listenToBudgets(userId: userId)
            plannedWorkoutService.listen(userId: userId)
            strengthSessionService.listen(userId: userId)

            // When this task is cancelled (sign-out or userId change), stop listeners
            await withTaskCancellationHandler {
                // Task body has already run above; just suspend until cancelled
                while !Task.isCancelled {
                    try? await Task.sleep(for: .seconds(86400))
                }
            } onCancel: {
                Task { @MainActor in
                    mealService.stopListening()
                    burnService.stopListening()
                    budgetService.stopListening()
                    plannedWorkoutService.stopListening()
                    strengthSessionService.stopListening()
                }
            }
        }
    }
}

#Preview {
    MainTabView()
        .previewEnvironment()
}
