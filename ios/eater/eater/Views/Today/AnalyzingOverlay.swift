import SwiftUI

struct AnalyzingOverlay: View {
    @State private var pulse = false

    var body: some View {
        VStack(spacing: Spacing.md) {
            Image(systemName: "fork.knife")
                .font(.system(size: 36, weight: .medium))
                .foregroundStyle(.brand)
                .symbolEffect(.pulse.wholeSymbol, options: .repeating, value: pulse)

            Text("Analyzing your meal...")
                .font(.subheadline)
                .fontWeight(.medium)
                .foregroundStyle(.primary.opacity(0.6))

            ProgressView()
                .tint(.brand)
                .scaleEffect(0.8)
        }
        .frame(maxWidth: .infinity, minHeight: 200)
        .glassCard()
        .onAppear { pulse = true }
    }
}

#Preview {
    AnalyzingOverlay()
        .padding()
}
