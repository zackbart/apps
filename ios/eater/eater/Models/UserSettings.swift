import Foundation

struct UserSettings: Codable {
    var dailySteps: Int
    var dailyStepCalories: Int
    var proteinGoalG: Int?
    var carbsGoalG: Int?
    var fatGoalG: Int?
}
