import Foundation
import FirebaseFirestore

struct MealItem: Codable {
    var name: String
    var quantity: String
    var calories: Int
    var proteinG: Int
    var carbsG: Int
    var fatG: Int
    var fiberG: Int

    init(name: String, quantity: String, calories: Int, proteinG: Int, carbsG: Int, fatG: Int, fiberG: Int = 0) {
        self.name = name
        self.quantity = quantity
        self.calories = calories
        self.proteinG = proteinG
        self.carbsG = carbsG
        self.fatG = fatG
        self.fiberG = fiberG
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        name = try container.decode(String.self, forKey: .name)
        quantity = try container.decode(String.self, forKey: .quantity)
        calories = Int(try container.decode(Double.self, forKey: .calories).rounded())
        proteinG = Int(try container.decode(Double.self, forKey: .proteinG).rounded())
        carbsG = Int(try container.decode(Double.self, forKey: .carbsG).rounded())
        fatG = Int(try container.decode(Double.self, forKey: .fatG).rounded())
        // Optional/defaulted so meals logged before fiber tracking still decode.
        fiberG = Int((try container.decodeIfPresent(Double.self, forKey: .fiberG) ?? 0).rounded())
    }
}

struct Meal: Identifiable, Codable {
    @DocumentID var id: String?
    var userId: String
    var createdAt: String
    var name: String
    var description: String?
    var calories: Int
    var proteinG: Int
    var carbsG: Int
    var fatG: Int
    var fiberG: Int
    var confidence: String // "low" | "medium" | "high"
    var portionNotes: String?
    var items: [MealItem]?
    var mealType: String?

    var date: Date {
        DayBoundary.parseDate(from: createdAt)
    }

    init(id: String? = nil, userId: String, createdAt: String, name: String, description: String? = nil,
         calories: Int, proteinG: Int, carbsG: Int, fatG: Int, fiberG: Int = 0, confidence: String,
         portionNotes: String? = nil, items: [MealItem]? = nil, mealType: String? = nil) {
        self.id = id
        self.userId = userId
        self.createdAt = createdAt
        self.name = name
        self.description = description
        self.calories = calories
        self.proteinG = proteinG
        self.carbsG = carbsG
        self.fatG = fatG
        self.fiberG = fiberG
        self.confidence = confidence
        self.portionNotes = portionNotes
        self.items = items
        self.mealType = mealType
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        _id = try container.decode(DocumentID<String>.self, forKey: .id)
        userId = try container.decode(String.self, forKey: .userId)
        createdAt = try container.decode(String.self, forKey: .createdAt)
        name = try container.decode(String.self, forKey: .name)
        description = try container.decodeIfPresent(String.self, forKey: .description)
        calories = Int(try container.decode(Double.self, forKey: .calories).rounded())
        proteinG = Int(try container.decode(Double.self, forKey: .proteinG).rounded())
        carbsG = Int(try container.decode(Double.self, forKey: .carbsG).rounded())
        fatG = Int(try container.decode(Double.self, forKey: .fatG).rounded())
        // Optional/defaulted so meals logged before fiber tracking still decode.
        fiberG = Int((try container.decodeIfPresent(Double.self, forKey: .fiberG) ?? 0).rounded())
        confidence = try container.decode(String.self, forKey: .confidence)
        portionNotes = try container.decodeIfPresent(String.self, forKey: .portionNotes)
        items = try container.decodeIfPresent([MealItem].self, forKey: .items)
        mealType = try container.decodeIfPresent(String.self, forKey: .mealType)
    }
}
