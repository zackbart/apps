import SwiftUI
import FirebaseCore
import GoogleSignIn

@main
struct eaterApp: App {
    @State private var authService: AuthService
    @State private var mealService = MealService()
    @State private var burnService = BurnService()
    @State private var stepsService = StepsService()
    @State private var healthKitService = HealthKitService()
    @State private var budgetService = BudgetService()
    @State private var macroGoalsService = MacroGoalsService()
    @State private var onboardingService = OnboardingService()
    @State private var navigationState = NavigationState()
    @Environment(\.scenePhase) private var scenePhase

    init() {
        FirebaseApp.configure()
        BackgroundRefreshManager.register()
        // AuthService must be created AFTER FirebaseApp.configure()
        _authService = State(initialValue: AuthService())
    }

    var body: some Scene {
        WindowGroup {
            Group {
                if authService.isLoading || (authService.isSignedIn && onboardingService.isLoading) {
                    VStack(spacing: 12) {
                        Image("AppLogo")
                            .resizable()
                            .scaledToFit()
                            .frame(width: 80, height: 80)
                            .clipShape(RoundedRectangle(cornerRadius: 18))
                        Text("Eater")
                            .font(.title2)
                            .fontWeight(.bold)
                        ProgressView()
                            .tint(.brand)
                    }
                } else if authService.isSignedIn && !onboardingService.hasSeenOnboarding {
                    OnboardingView(isReplay: false)
                } else if authService.isSignedIn {
                    MainTabView()
                } else {
                    LoginView()
                }
            }
            .animation(.smooth, value: authService.isSignedIn)
            .animation(.smooth, value: onboardingService.hasSeenOnboarding)
            .environment(authService)
            .environment(mealService)
            .environment(burnService)
            .environment(stepsService)
            .environment(healthKitService)
            .environment(budgetService)
            .environment(macroGoalsService)
            .environment(onboardingService)
            .environment(navigationState)
            .onOpenURL { url in
                GIDSignIn.sharedInstance.handle(url)
            }
            .onChange(of: authService.userId) { _, newUserId in
                if let userId = newUserId {
                    Task { await onboardingService.loadOnboardingStatus(userId: userId) }
                } else {
                    // Sign-out: drop every cached row so the next account can't see it.
                    onboardingService.reset()
                    mealService.reset()
                    burnService.reset()
                    budgetService.reset()
                    stepsService.reset()
                    macroGoalsService.reset()
                }
            }
            .onChange(of: scenePhase) { _, newPhase in
                if newPhase == .active {
                    Task { await handleActivation() }
                } else if newPhase == .background {
                    BackgroundRefreshManager.scheduleRefresh()
                }
            }
            // One observer over everything the widget draws. Per-value observers missed
            // carbs/fat changes, and the manager itself skips the write when the
            // snapshot is unchanged.
            .onChange(of: widgetSnapshot) { _, snapshot in
                WidgetDataManager.update(snapshot)
            }
            .onAppear {
                WidgetDataManager.update(widgetSnapshot)
            }
        }
    }

    /// Foreground activation refreshes **today** only.
    ///
    /// The multi-day rollup and body-metric backfill are ~11 HealthKit queries per day
    /// plus eight body-metric streams and their uploads — far too much to repeat every
    /// time the app comes forward. `syncFullHistoryIfDue` runs them at most once a day
    /// (and right after Health access is granted).
    private func handleActivation() async {
        await healthKitService.refreshAuthorizationState()
        await healthKitService.fetchTodaySummary()

        guard let userId = authService.userId else { return }
        await budgetService.saveTodayBudget(
            healthKitService.todayTotalCalories > 0
                ? healthKitService.todayTotalCalories
                : stepsService.totalBudget(activityCalories: burnService.todayActivityCalories),
            userId: userId
        )
        await healthKitService.syncFullHistoryIfDue(userId: userId, dailyDays: 7, bodyDays: 14)
    }

    private static let dateFormatter: DateFormatter = {
        let f = DateFormatter()
        f.dateFormat = "yyyy-MM-dd"
        f.timeZone = .current
        return f
    }()

    /// Current widget contents. Reading it inside `body` registers observation on every
    /// value it touches, so any one of them changing re-evaluates the snapshot.
    private var widgetSnapshot: WidgetSnapshot {
        let dateKey = Self.dateFormatter.string(from: Date())
        let goals = macroGoalsService
        return WidgetSnapshot(
            consumed: mealService.todayCalories,
            budget: budgetService.dailyBudgets[dateKey] ?? 0,
            proteinG: mealService.todayProtein,
            carbsG: mealService.todayCarbs,
            fatG: mealService.todayFat,
            goalMode: goals.goalMode.rawValue,
            proteinGoalG: goals.proteinGoalG,
            carbsGoalG: goals.carbsGoalG,
            fatGoalG: goals.fatGoalG,
            proteinRatio: goals.proteinRatio,
            carbsRatio: goals.carbsRatio,
            fatRatio: goals.fatRatio
        )
    }
}
