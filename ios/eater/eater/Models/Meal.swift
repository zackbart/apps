import Foundation
import FirebaseFirestore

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
    var confidence: String // "low" | "medium" | "high"
    var portionNotes: String?

    var date: Date {
        ISO8601DateFormatter().date(from: createdAt) ?? Date()
    }
}
