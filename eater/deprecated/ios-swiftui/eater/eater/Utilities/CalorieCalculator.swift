import Foundation

enum CalorieCalculator {
    static let baseBMR = 1500
    static let caloriesPerStep = 0.035

    /// Matches the server's stepsToCalories formula: 1500 + steps * 0.035
    /// Crude fallback used only when we can't derive a real BMR from body stats.
    static func stepsToCalories(_ steps: Int) -> Int {
        Int((Double(baseBMR) + Double(steps) * caloriesPerStep).rounded())
    }

    // MARK: - BMR (basal metabolic rate)

    enum BiologicalSex {
        case male
        case female
    }

    /// Body stats needed to compute a real BMR. All optional so callers can
    /// pass whatever Apple Health exposes; `mifflinStJeorBMR` returns nil when
    /// the required subset is missing (triggering the steps fallback upstream).
    struct BodyStats {
        var weightKg: Double?
        var heightCm: Double?
        var age: Int?
        var sex: BiologicalSex?
        /// Lean body mass in kg — only used for Katch-McArdle when body fat is known.
        var leanBodyMassKg: Double?
        /// Body fat as a fraction 0...1 (HealthKit's `.percent()` basis).
        var bodyFatFraction: Double?
    }

    /// Mifflin-St Jeor BMR (the modern standard, ±10% of measured RMR for ~82% of
    /// non-obese adults). Returns nil if weight, height, age, or sex is missing.
    ///   Men:   BMR = 10·W(kg) + 6.25·H(cm) − 5·age + 5
    ///   Women: BMR = 10·W(kg) + 6.25·H(cm) − 5·age − 161
    static func mifflinStJeorBMR(_ stats: BodyStats) -> Int? {
        guard let weightKg = stats.weightKg, weightKg > 0,
              let heightCm = stats.heightCm, heightCm > 0,
              let age = stats.age, age > 0,
              let sex = stats.sex else {
            return nil
        }

        let base = 10 * weightKg + 6.25 * heightCm - 5 * Double(age)
        let bmr: Double
        switch sex {
        case .male: bmr = base + 5
        case .female: bmr = base - 161
        }
        guard bmr.isFinite, bmr > 0 else { return nil }
        return Int(bmr.rounded())
    }

    /// Katch-McArdle BMR (`370 + 21.6·LBM`). More accurate for lean/muscular
    /// users but only valid when body composition is known, so we use it ONLY
    /// when a lean body mass (derived from a measured body-fat %) is available.
    /// Returns nil otherwise.
    static func katchMcArdleBMR(_ stats: BodyStats) -> Int? {
        // Prefer an explicit lean mass sample; otherwise derive it from weight
        // and a measured body-fat fraction. Without a body-fat measurement we
        // can't use Katch-McArdle, so we bail to Mifflin-St Jeor upstream.
        let leanMassKg: Double?
        if let lbm = stats.leanBodyMassKg, lbm > 0 {
            leanMassKg = lbm
        } else if let weightKg = stats.weightKg, weightKg > 0,
                  let bodyFat = stats.bodyFatFraction, bodyFat > 0, bodyFat < 1 {
            leanMassKg = weightKg * (1 - bodyFat)
        } else {
            leanMassKg = nil
        }

        guard let lbm = leanMassKg, lbm > 0 else { return nil }
        let bmr = 370 + 21.6 * lbm
        guard bmr.isFinite, bmr > 0 else { return nil }
        return Int(bmr.rounded())
    }

    /// Best-available BMR from the given stats: Katch-McArdle when body
    /// composition is known, else Mifflin-St Jeor. Returns nil when neither
    /// formula has enough inputs (caller should then fall back to the steps formula).
    static func bestBMR(_ stats: BodyStats) -> Int? {
        // Katch-McArdle only when a real body-fat/lean-mass measurement exists.
        if (stats.bodyFatFraction != nil || stats.leanBodyMassKg != nil),
           let katch = katchMcArdleBMR(stats) {
            return katch
        }
        return mifflinStJeorBMR(stats)
    }
}
