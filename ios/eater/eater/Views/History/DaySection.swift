import SwiftUI

struct DaySection: View {
    let group: DayGroup

    var body: some View {
        Section {
            VStack(spacing: 0) {
                ForEach(group.entries, id: \.id) { entry in
                    switch entry {
                    case .meal(let meal):
                        MealRow(meal: meal)
                    case .burn(let burn):
                        BurnRow(burn: burn)
                    }

                    if entry.id != group.entries.last?.id {
                        Divider()
                    }
                }
            }
            .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 12))
            .padding(.horizontal)
        } header: {
            daySummaryHeader
        }
    }

    private var daySummaryHeader: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(DayBoundary.displayString(for: group.date))
                .font(.headline)

            HStack(spacing: 12) {
                Text("\(group.consumedCalories) kcal")
                    .foregroundStyle(.brand)

                if group.burnedCalories > 0 {
                    Text("-\(group.burnedCalories) burned")
                        .foregroundStyle(.burn)
                }

                let net = group.netCalories
                Text("Net: \(net)")
                    .foregroundStyle(net <= 0 ? .green : .red)

                Spacer()

                Text("P\(group.totalProtein)")
                Text("C\(group.totalCarbs)")
                    .hidden() // hidden on small screens, matching web
                Text("F\(group.totalFat)")
            }
            .font(.caption)
            .foregroundStyle(.secondary)
        }
        .padding(.horizontal)
        .padding(.vertical, 6)
        .background(.bar)
    }
}
