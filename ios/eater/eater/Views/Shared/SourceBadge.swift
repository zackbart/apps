import SwiftUI

struct SourceBadge: View {
    let source: String

    private var color: Color {
        switch source {
        case "strava": Color(red: 0.99, green: 0.30, blue: 0.01) // Strava orange #FC4C02
        case "healthkit": .red
        default: .secondary
        }
    }

    private var label: String {
        switch source {
        case "strava": "Strava"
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
        SourceBadge(source: "strava")
        SourceBadge(source: "healthkit")
        SourceBadge(source: "api")
    }
}
