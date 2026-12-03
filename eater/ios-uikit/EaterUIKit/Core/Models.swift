import Foundation

struct MealItem: Codable, Hashable {
    let name: String
    let quantity: String
    let calories: Double
    let proteinG: Double
    let carbsG: Double
    let fatG: Double
    let fiberG: Double
}

struct Meal: Codable, Hashable, Identifiable {
    let id: String
    let userId: String
    let name: String
    let description: String?
    let calories: Double
    let proteinG: Double
    let carbsG: Double
    let fatG: Double
    let fiberG: Double
    let confidence: String
    let portionNotes: String?
    let mealType: String?
    let consumedAt: String
    let consumedDate: String
    let createdAt: String
    let updatedAt: String?
    let items: [MealItem]

    var consumedDateValue: Date { ISO8601DateFormatter().date(from: consumedAt) ?? .now }
}

struct ClarificationQuestion: Codable, Hashable, Identifiable {
    let id: String
    let question: String
    let options: [String]
    let assumed: String
    let itemIndex: Int?
}

struct MealDraftResponse: Codable {
    enum Status: String, Codable { case saved, needsClarification = "needs_clarification" }
    let status: Status
    let draftId: String?
    let name: String
    let items: [MealItem]
    let calories: Double
    let proteinG: Double
    let carbsG: Double
    let fatG: Double
    let fiberG: Double?
    let confidence: String
    let questions: [ClarificationQuestion]
    let mealType: String?
    let id: String?
    let createdAt: String?
    let consumedAt: String?
    let consumedDate: String?
}

struct TodaySummary: Codable {
    let calories: Double
    let proteinG: Double
    let carbsG: Double
    let fatG: Double
    let fiberG: Double
    let mealCount: Int
}

struct BudgetResponse: Codable {
    let budget: Double?
    let budgetSource: String
    let basal: Double?
    let basalSource: String?
    let activeEnergy: Double?
    let activitySource: String?
}

struct DailyBudget: Codable { let date: String; let budget: Double }

struct DailySummary: Codable, Hashable {
    let id: String
    let date: String
    let calories: Double
    let proteinG: Double
    let carbsG: Double
    let fatG: Double
    let fiberG: Double
    let mealCount: Int
    let budget: Double?
    let budgetSource: String
    let updatedAt: String
}

struct SettingsResponse: Codable {
    let displayName: String?
    let dailySteps: Double?
    let dailyStepCalories: Double?
    let budgetSource: String?
    let timezone: String?
    let macroGoalMode: String?
    let proteinGoalG: Double?
    let carbsGoalG: Double?
    let fatGoalG: Double?
    let proteinRatio: Double?
    let carbsRatio: Double?
    let fatRatio: Double?
    let healthSyncEnabled: Bool?
    let healthKitLastSyncAt: String?
}

struct StepSettings: Codable { let steps: Double; let calories: Double }
struct MutationResponse: Codable { let deleted: Bool?; let disconnected: Bool?; let updated: Bool?; let synced: Int? }

struct MealDraftRequest: Encodable {
    let imageBase64: String?
    let mimeType: String?
    let description: String
    let consumedAt: String
    let mealType: String?
}

struct DraftAnswersRequest: Encodable { let answers: [String: String] }
struct EditMealRequest: Encodable { let prompt: String }
struct PatchMealRequest: Encodable { let name: String?; let consumedAt: String?; let mealType: String? }
struct StepsRequest: Encodable { let steps: Int }

struct SettingsPatchRequest: Encodable {
    var displayName: String?
    var macroGoalMode: String?
    var proteinGoalG: Int?
    var carbsGoalG: Int?
    var fatGoalG: Int?
    var proteinRatio: Int?
    var carbsRatio: Int?
    var fatRatio: Int?
    var timezone: String?
    var healthSyncEnabled: Bool?
    var healthKitLastSyncAt: String?
}

struct HealthSyncRequest: Encodable {
    struct Day: Encodable {
        let date: String
        let activeKcal: Int?
        let steps: Int?
        let updatedAt: String
    }
    struct Profile: Encodable {
        let weightKg: Double?
        let heightCm: Double?
        let age: Int?
        let biologicalSex: String?
        let updatedAt: String
    }
    let dailyHealth: [Day]
    let profile: Profile
}

extension JSONDecoder {
    static let eater = JSONDecoder()
}

extension JSONEncoder {
    static let eater = JSONEncoder()
}
