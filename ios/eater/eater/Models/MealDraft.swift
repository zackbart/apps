import Foundation

struct ClarificationQuestion: Identifiable, Codable {
    var id: String
    var question: String
    var options: [String]
    var assumed: String
    var itemIndex: Int?
}

/// Reply from the draft endpoints (`POST /meals/drafts`, `.../answers`, `.../confirm`).
///
/// One type, two shapes, discriminated by `status`:
/// - `.saved` — the meal is persisted; `id`, `createdAt`, `consumedAt`, `consumedDate` are set.
/// - `.needsClarification` — the server parked the analysis as a draft; `draftId` and
///   `questions` are set. The client only holds the opaque `draftId`; the analysis state
///   stays server-side.
struct MealDraftResponse: Codable {
    enum Status: String, Codable {
        case saved
        case needsClarification = "needs_clarification"
    }

    var status: Status
    var draftId: String?
    var name: String
    var items: [MealItem]
    var calories: Int
    var proteinG: Int
    var carbsG: Int
    var fatG: Int
    var fiberG: Int? = nil
    var confidence: String
    var questions: [ClarificationQuestion]
    var mealType: String? = nil
    var id: String?
    var createdAt: String?
    var consumedAt: String?
    var consumedDate: String?

    var needsClarification: Bool { status == .needsClarification }

    /// Convert to a Meal once saved.
    func toMeal() -> Meal? {
        guard status == .saved, let id, let createdAt else { return nil }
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
            mealType: mealType,
            consumedAt: consumedAt,
            consumedDate: consumedDate
        )
    }
}
