import SwiftUI

struct ConfidenceBadge: View {
    let confidence: String

    private var color: Color {
        switch confidence {
        case "high": .success
        case "medium": .warning
        case "low": .error
        default: .secondary
        }
    }

    private var icon: String {
        switch confidence {
        case "high": "checkmark.circle.fill"
        case "medium": "exclamationmark.circle.fill"
        case "low": "xmark.circle.fill"
        default: "questionmark.circle.fill"
        }
    }

    var body: some View {
        Label(confidence.capitalized, systemImage: icon)
            .font(.caption)
            .fontWeight(.medium)
            .foregroundStyle(color)
            .padding(.horizontal, 8)
            .padding(.vertical, 3)
            .background(color.opacity(0.15), in: Capsule())
            .accessibilityLabel("Confidence: \(confidence)")
    }
}

#Preview {
    HStack {
        ConfidenceBadge(confidence: "high")
        ConfidenceBadge(confidence: "medium")
        ConfidenceBadge(confidence: "low")
    }
}
