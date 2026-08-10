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
    @State private var challengeService = ChallengeService()
    @State private var crewService = CrewService()
    @State private var plannedWorkoutService = PlannedWorkoutService()
    @State private var strengthSessionService = StrengthSessionService()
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
            .environment(challengeService)
            .environment(crewService)
            .environment(plannedWorkoutService)
            .environment(strengthSessionService)
            .environment(navigationState)
            .onOpenURL { url in
                GIDSignIn.sharedInstance.handle(url)
            }
            .onChange(of: authService.userId) { _, newUserId in
                if let userId = newUserId {
                    Task { await onboardingService.loadOnboardingStatus(userId: userId) }
                } else {
                    onboardingService.reset()
                    crewService.reset()
                }
            }
            .onChange(of: scenePhase) { _, newPhase in
                if newPhase == .active {
                    Task {
                        // Refresh HealthKit data every time the app comes to foreground
                        await healthKitService.refreshAuthorizationState()
                        await healthKitService.fetchTodaySummary()
                        if let userId = authService.userId {
                            await budgetService.saveTodayBudget(
                                healthKitService.todayTotalCalories > 0
                                    ? healthKitService.todayTotalCalories
                                    : stepsService.totalBudget(activityCalories: burnService.todayActivityCalories),
                                userId: userId
                            )
                            if healthKitService.isAuthorized {
                                await healthKitService.syncDailyHealth(userId: userId, lastNDays: 7)
                                await healthKitService.syncBodyMetrics(userId: userId, lastNDays: 14)
                            }
                        }
                    }
                } else if newPhase == .background {
                    BackgroundRefreshManager.scheduleRefresh()
                }
            }
            .onChange(of: mealService.todayCalories) { _, _ in
                updateWidget()
            }
            .onChange(of: mealService.todayProtein) { _, _ in
                updateWidget()
            }
            .onChange(of: budgetService.dailyBudgets) { _, _ in
                updateWidget()
            }
            .onChange(of: macroGoalsService.goalMode) { _, _ in
                updateWidget()
            }
            .onAppear {
                updateWidget()
            }
        }
    }

    private static let dateFormatter: DateFormatter = {
        let f = DateFormatter()
        f.dateFormat = "yyyy-MM-dd"
        f.timeZone = .current
        return f
    }()

    private func updateWidget() {
        let consumed = mealService.todayCalories
        let dateKey = Self.dateFormatter.string(from: Date())
        let budget = budgetService.dailyBudgets[dateKey] ?? 0
        let goals = macroGoalsService
        WidgetDataManager.update(
            consumed: consumed,
            budget: budget,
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
