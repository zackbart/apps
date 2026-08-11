import Foundation

struct ClarificationQuestion: Identifiable, Codable {
    var id: String
    var question: String
    var options: [String]
    var assumed: String
    var itemIndex: Int?
}

struct AnalysisResult: Codable {
    var name: String
    var items: [MealItem]
    var calories: Int
    var proteinG: Int
    var carbsG: Int
    var fatG: Int
    var fiberG: Int? = nil
    var confidence: String
    var questions: [ClarificationQuestion]
    var saved: Bool
    var id: String?
    var createdAt: String?
    var mealType: String? = nil

    /// Convert to a Meal when saved
    func toMeal() -> Meal? {
        guard saved, let id, let createdAt else { return nil }
        return Meal(
            id: id,
            userId: "",
            createdAt: createdAt,
            name: name,
            calories: calories,
            proteinG: proteinG,
            carbsG: carbsG,
            fatG: fatG,
            fiberG: fiberG ?? 0,
            confidence: confidence,
            items: items,
            mealType: mealType
        )
    }

    var needsClarification: Bool {
        !saved && !questions.isEmpty
    }
}
