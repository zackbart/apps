import Foundation

enum CalorieCalculator {
    static let baseBMR = 1500
    static let caloriesPerStep = 0.035

    /// Matches the server's stepsToCalories formula: 1500 + steps * 0.035
    static func stepsToCalories(_ steps: Int) -> Int {
        Int((Double(baseBMR) + Double(steps) * caloriesPerStep).rounded())
    }
}
