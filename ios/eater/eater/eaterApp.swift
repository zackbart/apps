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
    @Environment(\.scenePhase) private var scenePhase

    init() {
        FirebaseApp.configure()
        // AuthService must be created AFTER FirebaseApp.configure()
        _authService = State(initialValue: AuthService())
    }

    var body: some Scene {
        WindowGroup {
            Group {
                if authService.isLoading {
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
                } else if authService.isSignedIn {
                    MainTabView()
                } else {
                    LoginView()
                }
            }
            .animation(.smooth, value: authService.isSignedIn)
            .environment(authService)
            .environment(mealService)
            .environment(burnService)
            .environment(stepsService)
            .environment(healthKitService)
            .environment(budgetService)
            .onOpenURL { url in
                GIDSignIn.sharedInstance.handle(url)
            }
            .onChange(of: scenePhase) { _, newPhase in
                if newPhase == .active {
                    Task {
                        // Refresh HealthKit data every time the app comes to foreground
                        await healthKitService.fetchTodaySummary()
                        if let userId = authService.userId {
                            await budgetService.saveTodayBudget(
                                healthKitService.todayTotalCalories > 0
                                    ? healthKitService.todayTotalCalories
                                    : stepsService.totalBudget(activityCalories: burnService.todayActivityCalories),
                                userId: userId
                            )
                        }
                    }
                }
            }
        }
    }
}
