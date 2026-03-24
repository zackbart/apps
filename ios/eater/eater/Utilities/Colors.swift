import SwiftUI

extension Color {
    static let brand = Color(red: 0, green: 0.42, blue: 0.34) // #006B57
    static let burn = Color(red: 0.96, green: 0.62, blue: 0.04) // F59E0B amber
    static let strava = Color(red: 0.99, green: 0.30, blue: 0.01) // #FC4C02
    static let success: Color = .green
    static let error: Color = .red
}

extension ShapeStyle where Self == Color {
    static var brand: Color { Color.brand }
    static var burn: Color { Color.burn }
    static var strava: Color { Color.strava }
    static var success: Color { Color.success }
    static var error: Color { Color.error }
}
