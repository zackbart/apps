import Foundation

struct ChallengeCriteria: Codable {
    var type: String // "logging_streak" | "protein_target"
    var targetDays: Int
    var totalDays: Int?
    var targetG: Int?
}

struct Challenge: Identifiable, Codable {
    var id: String
    var name: String
    var description: String
    var criteria: ChallengeCriteria
    var startDate: String // YYYY-MM-DD
    var endDate: String // YYYY-MM-DD
    var createdAt: String
    var joined: Bool
    var completed: Bool
}

struct ChallengeProgressDay: Codable {
    var date: String
    var met: Bool
}

struct ChallengeProgressInfo: Codable {
    var qualifyingDays: Int
    var targetDays: Int
    var totalDays: Int
    var daysElapsed: Int
    var details: [ChallengeProgressDay]
}

struct ChallengeProgress: Codable {
    var challenge: ChallengeDetail
    var joined: Bool
    var joinedAt: String?
    var completed: Bool
    var completedAt: String?
    var progress: ChallengeProgressInfo?
}

struct ChallengeDetail: Codable {
    var id: String
    var name: String
    var description: String
    var criteria: ChallengeCriteria
    var startDate: String
    var endDate: String
    var createdAt: String
}
