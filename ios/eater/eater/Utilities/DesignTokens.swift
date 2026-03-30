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

// MARK: - Warm Background

extension View {
    func warmBackground() -> some View {
        self.background {
            LinearGradient(
                colors: [Color.warmCream, Color.warmSage],
                startPoint: .topLeading,
                endPoint: .bottomTrailing
            )
            .ignoresSafeArea()
            .environment(\.colorScheme, .light)
        }
    }
}

// MARK: - Staggered Entrance

struct StaggeredAppear: ViewModifier {
    let index: Int
    @State private var appeared = false

    func body(content: Content) -> some View {
        content
            .opacity(appeared ? 1 : 0)
            .offset(y: appeared ? 0 : 12)
            .animation(
                .spring(duration: 0.45, bounce: 0.15).delay(Double(index) * 0.08),
                value: appeared
            )
            .onAppear { appeared = true }
    }
}

extension View {
    func staggerIn(index: Int) -> some View {
        modifier(StaggeredAppear(index: index))
    }
}
