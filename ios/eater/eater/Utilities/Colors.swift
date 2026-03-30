import SwiftUI

extension Color {
    // Adaptive color helper — returns different values for light vs dark
    private static func adaptive(light: Color, dark: Color) -> Color {
        Color(UIColor { traits in
            traits.userInterfaceStyle == .dark ? UIColor(dark) : UIColor(light)
        })
    }

    // Core palette — earthy greens & warm neutrals, dark-mode boosted
    static let brand = adaptive(
        light: Color(red: 0.18, green: 0.42, blue: 0.25),  // #2d6b3f forest green
        dark: Color(red: 0.35, green: 0.68, blue: 0.45)     // brighter forest green
    )
    static let burn = adaptive(
        light: Color(red: 0.77, green: 0.60, blue: 0.23),   // #c49a3a earthy amber
        dark: Color(red: 0.88, green: 0.72, blue: 0.35)
    )
    static let strava = Color(red: 0.99, green: 0.30, blue: 0.01)  // #FC4C02 — bright enough
    static let success = adaptive(
        light: Color(red: 0.23, green: 0.54, blue: 0.36),   // #3a8a5c
        dark: Color(red: 0.38, green: 0.72, blue: 0.50)
    )
    static let error = adaptive(
        light: Color(red: 0.78, green: 0.35, blue: 0.23),   // #c75a3a muted coral
        dark: Color(red: 0.92, green: 0.50, blue: 0.38)
    )
    static let warning = adaptive(
        light: Color(red: 0.77, green: 0.60, blue: 0.23),
        dark: Color(red: 0.88, green: 0.72, blue: 0.35)
    )

    // Macro nutrient colors — boosted for dark mode readability
    static let protein = adaptive(
        light: Color(red: 0.75, green: 0.44, blue: 0.28),   // #c07048 terracotta
        dark: Color(red: 0.90, green: 0.58, blue: 0.40)
    )
    static let carbs = adaptive(
        light: Color(red: 0.29, green: 0.54, blue: 0.42),   // #4a8a6a sage
        dark: Color(red: 0.45, green: 0.74, blue: 0.58)
    )
    static let fat = adaptive(
        light: Color(red: 0.72, green: 0.60, blue: 0.25),   // #b89840 amber/gold
        dark: Color(red: 0.88, green: 0.75, blue: 0.38)
    )

    // Background gradient colors
    static let warmCream = Color(red: 0.96, green: 0.94, blue: 0.91)  // #f5f0e8
    static let warmSage = Color(red: 0.88, green: 0.92, blue: 0.87)   // cream-to-sage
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
