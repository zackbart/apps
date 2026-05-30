import Foundation

// MARK: - Browse / Summary

/// One row in the "browse crews" list (GET /crews).
struct CrewSummary: Codable, Identifiable {
    let id: String
    let name: String
    let memberCount: Int
    let memberPreview: [MemberPreview]

    struct MemberPreview: Codable {
        let displayName: String?
        let photoURL: String?
    }
}

// MARK: - Mine

/// Response wrapper for GET /crews/mine.
struct MineResponse: Codable {
    let crew: CrewDetail?
    let isAdmin: Bool?
}

struct CrewDetail: Codable, Identifiable {
    let id: String
    let name: String
    let members: [CrewMember]
}

struct CrewMember: Codable, Identifiable {
    let uid: String
    let displayName: String?
    let photoURL: String?
    let today: MemberToday

    var id: String { uid }
}

struct MemberToday: Codable {
    let calories: Int
    let proteinG: Int
    let carbsG: Int
    let fatG: Int
    let mealCount: Int
    let burnedCalories: Int
}

// MARK: - Feed

/// A single item in the crew feed (GET /crews/feed).
/// The API uses a type discriminator field; we decode manually.
struct FeedItem: Identifiable {
    let id: String
    let uid: String
    let memberName: String?
    let memberPhotoURL: String?
    let createdAt: String
    var reactions: [Reaction]
    let content: FeedContent

    var date: Date { DayBoundary.parseDate(from: createdAt) }
}

enum FeedContent {
    case meal(APIMeal)
    case burn(APIBurn)
}

struct APIMeal: Codable {
    let name: String
    let calories: Int
    let proteinG: Int
    let carbsG: Int
    let fatG: Int
    let mealType: String?
    let description: String?
    let portionNotes: String?
}

struct APIBurn: Codable {
    let activityName: String
    let calories: Int
    let durationMinutes: Int?
    let source: String
}

struct Reaction: Codable {
    let uid: String
    let emoji: String
}

// MARK: - FeedItem Codable support

extension FeedItem: Codable {
    enum CodingKeys: String, CodingKey {
        case type, id, uid, memberName, memberPhotoURL, createdAt, reactions
        // meal fields
        case name, calories, proteinG, carbsG, fatG, mealType, description, portionNotes
        // burn fields
        case activityName, durationMinutes, source
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let type = try c.decode(String.self, forKey: .type)
        id = try c.decode(String.self, forKey: .id)
        uid = try c.decode(String.self, forKey: .uid)
        memberName = try c.decodeIfPresent(String.self, forKey: .memberName)
        memberPhotoURL = try c.decodeIfPresent(String.self, forKey: .memberPhotoURL)
        createdAt = try c.decode(String.self, forKey: .createdAt)
        reactions = (try? c.decode([Reaction].self, forKey: .reactions)) ?? []

        if type == "meal" {
            let meal = APIMeal(
                name: try c.decode(String.self, forKey: .name),
                calories: try c.decode(Int.self, forKey: .calories),
                proteinG: try c.decode(Int.self, forKey: .proteinG),
                carbsG: try c.decode(Int.self, forKey: .carbsG),
                fatG: try c.decode(Int.self, forKey: .fatG),
                mealType: try c.decodeIfPresent(String.self, forKey: .mealType),
                description: try c.decodeIfPresent(String.self, forKey: .description),
                portionNotes: try c.decodeIfPresent(String.self, forKey: .portionNotes)
            )
            content = .meal(meal)
        } else {
            let burn = APIBurn(
                activityName: try c.decode(String.self, forKey: .activityName),
                calories: try c.decode(Int.self, forKey: .calories),
                durationMinutes: try c.decodeIfPresent(Int.self, forKey: .durationMinutes),
                source: try c.decode(String.self, forKey: .source)
            )
            content = .burn(burn)
        }
    }

    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(id, forKey: .id)
        try c.encode(uid, forKey: .uid)
        try c.encodeIfPresent(memberName, forKey: .memberName)
        try c.encodeIfPresent(memberPhotoURL, forKey: .memberPhotoURL)
        try c.encode(createdAt, forKey: .createdAt)
        try c.encode(reactions, forKey: .reactions)
        switch content {
        case .meal(let m):
            try c.encode("meal", forKey: .type)
            try c.encode(m.name, forKey: .name)
            try c.encode(m.calories, forKey: .calories)
            try c.encode(m.proteinG, forKey: .proteinG)
            try c.encode(m.carbsG, forKey: .carbsG)
            try c.encode(m.fatG, forKey: .fatG)
            try c.encodeIfPresent(m.mealType, forKey: .mealType)
            try c.encodeIfPresent(m.description, forKey: .description)
            try c.encodeIfPresent(m.portionNotes, forKey: .portionNotes)
        case .burn(let b):
            try c.encode("burn", forKey: .type)
            try c.encode(b.activityName, forKey: .activityName)
            try c.encode(b.calories, forKey: .calories)
            try c.encodeIfPresent(b.durationMinutes, forKey: .durationMinutes)
            try c.encode(b.source, forKey: .source)
        }
    }
}

// MARK: - Member Profile

struct MemberProfileResponse: Codable {
    let profile: MemberProfile
    let today: MemberToday
    let recentMeals: [APIMealFull]
    let recentBurns: [APIBurnFull]
}

struct MemberProfile: Codable {
    let uid: String
    let displayName: String?
    let photoURL: String?
}

/// Full meal as returned by the profile endpoint — includes id and userId for display.
struct APIMealFull: Codable, Identifiable {
    let id: String
    let userId: String
    let createdAt: String
    let name: String
    let description: String?
    let calories: Int
    let proteinG: Int
    let carbsG: Int
    let fatG: Int
    let confidence: String
    let portionNotes: String?
    let mealType: String?

    var date: Date { DayBoundary.parseDate(from: createdAt) }
}

/// Full burn as returned by the profile endpoint.
struct APIBurnFull: Codable, Identifiable {
    let id: String
    let userId: String
    let source: String
    let activityName: String
    let calories: Int
    let durationMinutes: Int?
    let createdAt: String
    let externalId: String?

    var date: Date { DayBoundary.parseDate(from: createdAt) }
}
