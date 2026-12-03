import SwiftUI

struct SourceBadge: View {
    let source: String

    private var color: Color {
        switch source {
        case "healthkit": .red
        default: .secondary
        }
    }

    private var label: String {
        switch source {
        case "healthkit": "Health"
        case "api": "API"
        default: source.capitalized
        }
    }

    var body: some View {
        Text(label)
            .font(.caption2)
            .fontWeight(.semibold)
            .foregroundStyle(color)
            .padding(.horizontal, 6)
            .padding(.vertical, 2)
            .background(color.opacity(0.12), in: Capsule())
    }
}

#Preview {
    HStack {
        SourceBadge(source: "healthkit")
        SourceBadge(source: "api")
    }
}
