import SwiftUI

// MARK: - Spacing

enum Spacing {
    static let xs: CGFloat = 4
    static let sm: CGFloat = 8
    static let md: CGFloat = 16
    static let lg: CGFloat = 24
    static let xl: CGFloat = 32
}

// MARK: - Corner Radii

enum CornerRadius {
    static let sm: CGFloat = 8
    static let md: CGFloat = 12
    static let lg: CGFloat = 20
    static let xl: CGFloat = 20
}

// MARK: - Glass Card Modifier

extension View {
    func glassCard(cornerRadius: CGFloat = CornerRadius.lg, alignment: Alignment = .center) -> some View {
        self
            .padding(Spacing.md)
            .frame(maxWidth: .infinity, alignment: alignment)
            .glassEffect(.regular, in: .rect(cornerRadius: cornerRadius))
    }
}
