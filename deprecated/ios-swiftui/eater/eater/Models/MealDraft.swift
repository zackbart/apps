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

    init(
        status: Status,
        draftId: String? = nil,
        name: String,
        items: [MealItem],
        calories: Int,
        proteinG: Int,
        carbsG: Int,
        fatG: Int,
        fiberG: Int? = nil,
        confidence: String,
        questions: [ClarificationQuestion] = [],
        mealType: String? = nil,
        id: String? = nil,
        createdAt: String? = nil,
        consumedAt: String? = nil,
        consumedDate: String? = nil
    ) {
        self.status = status
        self.draftId = draftId
        self.name = name
        self.items = items
        self.calories = calories
        self.proteinG = proteinG
        self.carbsG = carbsG
        self.fatG = fatG
        self.fiberG = fiberG
        self.confidence = confidence
        self.questions = questions
        self.mealType = mealType
        self.id = id
        self.createdAt = createdAt
        self.consumedAt = consumedAt
        self.consumedDate = consumedDate
    }

    /// Totals are summed server-side and can come back fractional, so they are decoded
    /// as `Double` and rounded — matching `Meal` — rather than failing the whole
    /// response on one non-integer number.
    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        status = try container.decode(Status.self, forKey: .status)
        draftId = try container.decodeIfPresent(String.self, forKey: .draftId)
        name = try container.decode(String.self, forKey: .name)
        items = try container.decode([MealItem].self, forKey: .items)
        calories = Int(try container.decode(Double.self, forKey: .calories).rounded())
        proteinG = Int(try container.decode(Double.self, forKey: .proteinG).rounded())
        carbsG = Int(try container.decode(Double.self, forKey: .carbsG).rounded())
        fatG = Int(try container.decode(Double.self, forKey: .fatG).rounded())
        fiberG = try container.decodeIfPresent(Double.self, forKey: .fiberG).map { Int($0.rounded()) }
        confidence = try container.decode(String.self, forKey: .confidence)
        questions = try container.decodeIfPresent([ClarificationQuestion].self, forKey: .questions) ?? []
        mealType = try container.decodeIfPresent(String.self, forKey: .mealType)
        id = try container.decodeIfPresent(String.self, forKey: .id)
        createdAt = try container.decodeIfPresent(String.self, forKey: .createdAt)
        consumedAt = try container.decodeIfPresent(String.self, forKey: .consumedAt)
        consumedDate = try container.decodeIfPresent(String.self, forKey: .consumedDate)
    }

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
