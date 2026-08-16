import SwiftUI
import UIKit
import Combine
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
                    APIClient.clearCache()
                    onboardingService.reset()
                    mealService.reset()
                    burnService.reset()
                    budgetService.reset()
                    stepsService.reset()
                    macroGoalsService.reset()
                    healthKitService.reset()
                }
            }
            .onChange(of: scenePhase) { _, newPhase in
                if newPhase == .active {
                    Task { await handleActivation() }
                } else if newPhase == .background {
                    BackgroundRefreshManager.scheduleRefresh()
                }
            }
            // An app left open across midnight (or moved to another timezone) keeps
            // drawing yesterday: "today" is derived from the clock, and RefreshGate
            // suppresses ordinary refreshes for five minutes. Both notifications force
            // the day-scoped state to be rebuilt.
            .onReceive(Self.dayChangePublisher) { _ in
                Task { await handleDayRollover() }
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

    /// Midnight in the device's calendar, plus the system's catch-all for clock and
    /// timezone jumps. Merged into one stream because the response is identical, and
    /// built once so a body re-evaluation doesn't churn the subscription.
    private static let dayChangePublisher: AnyPublisher<Notification, Never> = {
        let center = NotificationCenter.default
        return center.publisher(for: .NSCalendarDayChanged)
            .merge(with: center.publisher(for: UIApplication.significantTimeChangeNotification))
            .receive(on: RunLoop.main)
            .eraseToAnyPublisher()
    }()

    /// The calendar day changed under a running app. Everything keyed on "today" — the
    /// meal buckets, the budget row, the widget snapshot — is now pointing at yesterday,
    /// so this bypasses the freshness windows rather than waiting them out.
    private func handleDayRollover() async {
        guard let userId = authService.userId else { return }

        async let meals: () = mealService.refreshForDayChange()
        async let burns: () = burnService.refresh(force: true)
        async let budgets: () = budgetService.refresh(force: true)
        async let health: () = healthKitService.fetchTodaySummary()
        _ = await (meals, burns, budgets, health)

        await budgetService.saveTodayBudget(currentBudget, userId: userId)
        // The snapshot's own values may be unchanged (a fresh day starts at zero
        // consumed), so the write is nudged rather than left to `onChange`.
        WidgetDataManager.update(widgetSnapshot)
    }

    /// Today's calorie budget: measured Health energy when we have it, else the
    /// step-derived estimate.
    private var currentBudget: Int {
        healthKitService.todayTotalCalories > 0
            ? healthKitService.todayTotalCalories
            : stepsService.totalBudget(activityCalories: burnService.todayActivityCalories)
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
        await budgetService.saveTodayBudget(currentBudget, userId: userId)
        await healthKitService.syncFullHistoryIfDue(userId: userId, dailyDays: 7, bodyDays: 14)
    }

    /// Current widget contents. Reading it inside `body` registers observation on every
    /// value it touches, so any one of them changing re-evaluates the snapshot.
    private var widgetSnapshot: WidgetSnapshot {
        // Keyed through DayBoundary so the lookup follows the device timezone instead
        // of one captured when the formatter was built.
        let dateKey = DayBoundary.localDateKey(for: Date())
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
