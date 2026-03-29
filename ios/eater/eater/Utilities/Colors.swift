import SwiftUI

extension Color {
    // Core palette — earthy greens & warm neutrals
    static let brand = Color(red: 0.18, green: 0.42, blue: 0.25) // #2d6b3f forest green
    static let burn = Color(red: 0.77, green: 0.60, blue: 0.23) // #c49a3a earthy amber
    static let strava = Color(red: 0.99, green: 0.30, blue: 0.01) // #FC4C02
    static let success = Color(red: 0.23, green: 0.54, blue: 0.36) // #3a8a5c
    static let error = Color(red: 0.78, green: 0.35, blue: 0.23) // #c75a3a muted coral
    static let warning = Color(red: 0.77, green: 0.60, blue: 0.23) // #c49a3a (same as burn)

    // Macro nutrient colors
    static let protein = Color(red: 0.75, green: 0.44, blue: 0.28) // #c07048 terracotta
    static let carbs = Color(red: 0.29, green: 0.54, blue: 0.42) // #4a8a6a sage
    static let fat = Color(red: 0.72, green: 0.60, blue: 0.25) // #b89840 amber/gold
}

extension ShapeStyle where Self == Color {
    static var brand: Color { Color.brand }
    static var burn: Color { Color.burn }
    static var strava: Color { Color.strava }
    static var success: Color { Color.success }
    static var error: Color { Color.error }
    static var warning: Color { Color.warning }
    static var protein: Color { Color.protein }
    static var carbs: Color { Color.carbs }
    static var fat: Color { Color.fat }
}
