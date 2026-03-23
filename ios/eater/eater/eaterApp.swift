import SwiftUI
import FirebaseCore
import GoogleSignIn

@main
struct eaterApp: App {
    @State private var authService: AuthService
    @State private var mealService = MealService()
    @State private var burnService = BurnService()
    @State private var stepsService = StepsService()
    @State private var stravaService = StravaService()
    @State private var healthKitService = HealthKitService()

    init() {
        FirebaseApp.configure()
        // AuthService must be created AFTER FirebaseApp.configure()
        _authService = State(initialValue: AuthService())
    }

    var body: some Scene {
        WindowGroup {
            Group {
                if authService.isLoading {
                    ProgressView()
                        .tint(.brand)
                } else if authService.isSignedIn {
                    MainTabView()
                } else {
                    LoginView()
                }
            }
            .environment(authService)
            .environment(mealService)
            .environment(burnService)
            .environment(stepsService)
            .environment(stravaService)
            .environment(healthKitService)
            .onOpenURL { url in
                GIDSignIn.sharedInstance.handle(url)
            }
        }
    }
}
