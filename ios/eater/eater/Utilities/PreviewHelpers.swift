import SwiftUI
import FirebaseCore

// MARK: - Preview Sample Data

enum PreviewData {
    static let meals: [Meal] = [
        Meal(
            id: "meal-1",
            userId: "preview-user",
            createdAt: ISO8601DateFormatter().string(from: Date()),
            name: "Grilled Chicken Salad",
            description: "Mixed greens with grilled chicken breast",
            calories: 420,
            proteinG: 38,
            carbsG: 12,
            fatG: 22,
            confidence: "high",
            portionNotes: "About 6oz chicken breast with 2 cups mixed greens",
            items: [
                MealItem(name: "Grilled chicken breast", quantity: "~6 oz", calories: 280, proteinG: 32, carbsG: 0, fatG: 12),
                MealItem(name: "Mixed greens", quantity: "~2 cups", calories: 20, proteinG: 2, carbsG: 4, fatG: 0),
                MealItem(name: "Olive oil dressing", quantity: "~1 tbsp", calories: 120, proteinG: 0, carbsG: 0, fatG: 14),
            ],
            mealType: "lunch"
        ),
        Meal(
            id: "meal-2",
            userId: "preview-user",
            createdAt: ISO8601DateFormatter().string(from: Date().addingTimeInterval(-3600)),
            name: "Oatmeal with Banana",
            description: "Steel cut oats with sliced banana and honey",
            calories: 310,
            proteinG: 8,
            carbsG: 58,
            fatG: 6,
            confidence: "medium",
            portionNotes: "1 cup cooked oats, 1 medium banana",
            mealType: "breakfast"
        ),
        Meal(
            id: "meal-3",
            userId: "preview-user",
            createdAt: ISO8601DateFormatter().string(from: Date().addingTimeInterval(-86400)),
            name: "Veggie Stir Fry",
            description: nil,
            calories: 380,
            proteinG: 14,
            carbsG: 45,
            fatG: 16,
            confidence: "medium",
            portionNotes: nil,
            mealType: "dinner"
        ),
    ]

    static let burns: [Burn] = [
        Burn(
            id: "burn-1",
            userId: "preview-user",
            source: "healthkit",
            activityName: "Run",
            calories: 320,
            durationMinutes: 35,
            createdAt: ISO8601DateFormatter().string(from: Date().addingTimeInterval(-7200)),
            externalId: "hk-1",
            distanceMeters: 5200,
            elevationGainMeters: 48,
            avgHeartRate: 152,
            maxHeartRate: 174
        ),
        Burn(
            id: "burn-2",
            userId: "preview-user",
            source: "strava",
            activityName: "Ride",
            calories: 480,
            durationMinutes: 60,
            createdAt: ISO8601DateFormatter().string(from: Date().addingTimeInterval(-86400 - 3600)),
            externalId: "strava-1"
        ),
    ]

    static var meal: Meal { meals[0] }
    static var burn: Burn { burns[0] }
}

// MARK: - Preview-Safe Services

/// Configures Firebase once for preview builds so services can be instantiated.
/// Safe to call multiple times — FirebaseApp.configure() is guarded.
private func ensureFirebaseForPreview() {
    if FirebaseApp.app() == nil {
        FirebaseApp.configure()
    }
}

extension AuthService {
    /// Creates an AuthService suitable for previews.
    /// Firebase must be configured first.
    static var preview: AuthService {
        ensureFirebaseForPreview()
        let service = AuthService()
        service.isLoading = false
        return service
    }

    /// Creates an AuthService that appears signed-in for previews.
    static var previewSignedIn: AuthService {
        ensureFirebaseForPreview()
        let service = AuthService()
        service.isLoading = false
        // user will be nil but views can still render their layout
        return service
    }
}

extension MealService {
    static var preview: MealService {
        let service = MealService()
        service.todayMeals = Array(PreviewData.meals.prefix(2))
        service.allMeals = PreviewData.meals
        return service
    }

    static var previewEmpty: MealService {
        MealService()
    }
}

extension BurnService {
    static var preview: BurnService {
        let service = BurnService()
        service.todayBurns = Array(PreviewData.burns.prefix(1))
        service.allBurns = PreviewData.burns
        return service
    }
}

extension StepsService {
    static var preview: StepsService {
        let service = StepsService()
        service.dailySteps = 8000
        service.dailyStepCalories = 1780
        return service
    }
}

extension HealthKitService {
    static var preview: HealthKitService {
        let service = HealthKitService()
        service.isAuthorized = true
        service.todaySteps = 8432
        service.todayActiveCalories = 280
        service.todayBasalCalories = 1520
        return service
    }

    static var previewDisconnected: HealthKitService {
        HealthKitService()
    }
}

extension BudgetService {
    static var preview: BudgetService {
        let service = BudgetService()
        let formatter = DateFormatter()
        formatter.dateFormat = "yyyy-MM-dd"
        let today = formatter.string(from: Date())
        let yesterday = formatter.string(from: Date().addingTimeInterval(-86400))
        service.dailyBudgets = [
            today: 1800,
            yesterday: 1750,
        ]
        return service
    }
}

extension MacroGoalsService {
    static var preview: MacroGoalsService {
        let service = MacroGoalsService()
        service.proteinGoalG = 150
        service.carbsGoalG = 200
        service.fatGoalG = 70
        return service
    }
}

extension ChallengeService {
    static var preview: ChallengeService {
        let service = ChallengeService()
        service.challenges = [
            Challenge(
                id: "challenge-1",
                name: "April Protein Push",
                description: "Hit 100g+ protein for 5 out of 7 days",
                criteria: ChallengeCriteria(type: "protein_target", targetDays: 5, totalDays: 7, targetG: 100),
                startDate: "2026-04-01",
                endDate: "2026-04-07",
                createdAt: "2026-04-01T00:00:00Z",
                joined: true,
                completed: false
            ),
            Challenge(
                id: "challenge-2",
                name: "7-Day Logging Streak",
                description: "Log at least one meal every day for a week",
                criteria: ChallengeCriteria(type: "logging_streak", targetDays: 7),
                startDate: "2026-04-07",
                endDate: "2026-04-13",
                createdAt: "2026-04-01T00:00:00Z",
                joined: false,
                completed: false
            ),
        ]
        return service
    }
}

extension PlannedWorkoutService {
    static var preview: PlannedWorkoutService {
        let service = PlannedWorkoutService()
        let today = ISO8601DateFormatter().string(from: Date())
        let dayFmt = DateFormatter()
        dayFmt.dateFormat = "yyyy-MM-dd"
        dayFmt.timeZone = .current
        let todayKey = dayFmt.string(from: Date())
        let tomorrowKey = dayFmt.string(from: Date().addingTimeInterval(86400))
        service.planned = [
            PlannedWorkout(
                id: "planned-1",
                userId: "preview-user",
                date: todayKey,
                type: WorkoutType.run.rawValue,
                estimatedDurationMin: 30,
                note: "Easy 5k",
                status: PlannedWorkoutStatus.planned.rawValue,
                matchedBurnId: nil,
                suggestedBurnId: "burn-1",
                createdAt: today,
                completedAt: nil
            ),
            PlannedWorkout(
                id: "planned-2",
                userId: "preview-user",
                date: tomorrowKey,
                type: WorkoutType.strength.rawValue,
                estimatedDurationMin: 45,
                note: nil,
                status: PlannedWorkoutStatus.planned.rawValue,
                matchedBurnId: nil,
                suggestedBurnId: nil,
                createdAt: today,
                completedAt: nil
            ),
        ]
        return service
    }
}

extension NavigationState {
    static var preview: NavigationState { NavigationState() }
}

extension OnboardingService {
    static var preview: OnboardingService {
        let service = OnboardingService()
        service.isLoading = false
        service.hasSeenOnboarding = true
        return service
    }

    static var previewFirstLaunch: OnboardingService {
        let service = OnboardingService()
        service.isLoading = false
        service.hasSeenOnboarding = false
        return service
    }
}

// MARK: - Preview Environment Modifier

extension View {
    /// Injects all services with sample data for SwiftUI previews.
    func previewEnvironment() -> some View {
        self
            .environment(AuthService.preview)
            .environment(MealService.preview)
            .environment(BurnService.preview)
            .environment(StepsService.preview)
            .environment(HealthKitService.preview)
            .environment(BudgetService.preview)
            .environment(MacroGoalsService.preview)
            .environment(OnboardingService.preview)
            .environment(ChallengeService.preview)
            .environment(CrewService.preview)
            .environment(PlannedWorkoutService.preview)
            .environment(NavigationState.preview)
    }
}
