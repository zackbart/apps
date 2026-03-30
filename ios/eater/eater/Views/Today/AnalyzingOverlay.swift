import SwiftUI

struct AnalyzingOverlay: View {
    @State private var pulse = false
    @State private var rotation = false

    var body: some View {
        VStack(spacing: Spacing.lg) {
            ZStack {
                // Outer glow ring
                Circle()
                    .fill(Color.brand.opacity(0.08))
                    .frame(width: 80, height: 80)
                    .scaleEffect(pulse ? 1.2 : 1.0)
                    .opacity(pulse ? 0 : 0.6)

                // Icon
                Image(systemName: "fork.knife")
                    .font(.system(size: 32, weight: .medium))
                    .foregroundStyle(.brand)
                    .symbolEffect(.pulse.wholeSymbol, options: .repeating, value: pulse)
            }

            VStack(spacing: Spacing.xs) {
                Text("Analyzing your meal...")
                    .font(.callout)
                    .fontWeight(.semibold)
                    .foregroundStyle(.primary.opacity(0.7))

                Text("This usually takes a few seconds")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }

            ProgressView()
                .tint(.brand)
        }
        .frame(maxWidth: .infinity, minHeight: 220)
        .glassCard()
        .onAppear {
            pulse = true
            withAnimation(.easeInOut(duration: 1.8).repeatForever(autoreverses: true)) {
                rotation = true
            }
        }
    }
}

#Preview {
    AnalyzingOverlay()
        .padding()
}
