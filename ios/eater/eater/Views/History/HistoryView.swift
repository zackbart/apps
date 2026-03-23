import SwiftUI

struct HistoryView: View {
    @Environment(AuthService.self) private var auth
    @Environment(MealService.self) private var mealService
    @Environment(BurnService.self) private var burnService

    var body: some View {
        NavigationStack {
            Group {
                if mealService.allMeals.isEmpty && burnService.allBurns.isEmpty {
                    emptyState
                } else {
                    dayList
                }
            }
            .navigationTitle("History")
        }
    }

    private var emptyState: some View {
        ContentUnavailableView {
            Label("No meals yet", systemImage: "fork.knife")
        } description: {
            Text("Log your first meal to see it here.")
        }
    }

    private var dayList: some View {
        let groups = groupedByDay()
        let subtitle = "\(mealService.allMeals.count) meals · \(burnService.allBurns.count) burns"

        return ScrollView {
            LazyVStack(spacing: 20, pinnedViews: .sectionHeaders) {
                Text(subtitle)
                    .font(.callout)
                    .foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal)

                ForEach(groups, id: \.date) { group in
                    DaySection(group: group)
                }
            }
            .padding(.vertical)
        }
    }

    // MARK: - Grouping Logic

    private func groupedByDay() -> [DayGroup] {
        var dayMap: [Date: DayGroup] = [:]

        for meal in mealService.allMeals {
            let day = DayBoundary.logicalDay(for: meal.createdAt)
            if dayMap[day] == nil {
                dayMap[day] = DayGroup(date: day)
            }
            dayMap[day]!.meals.append(meal)
        }

        for burn in burnService.allBurns {
            let day = DayBoundary.logicalDay(for: burn.createdAt)
            if dayMap[day] == nil {
                dayMap[day] = DayGroup(date: day)
            }
            dayMap[day]!.burns.append(burn)
        }

        return dayMap.values.sorted { $0.date > $1.date }
    }
}

struct DayGroup {
    let date: Date
    var meals: [Meal] = []
    var burns: [Burn] = []

    var consumedCalories: Int { meals.reduce(0) { $0 + $1.calories } }
    var burnedCalories: Int { burns.reduce(0) { $0 + $1.calories } }
    var netCalories: Int { consumedCalories - burnedCalories }
    var totalProtein: Int { meals.reduce(0) { $0 + $1.proteinG } }
    var totalCarbs: Int { meals.reduce(0) { $0 + $1.carbsG } }
    var totalFat: Int { meals.reduce(0) { $0 + $1.fatG } }

    /// Combined and sorted by time, newest first
    var entries: [DayEntry] {
        let mealEntries = meals.map { DayEntry.meal($0) }
        let burnEntries = burns.map { DayEntry.burn($0) }
        return (mealEntries + burnEntries).sorted { $0.createdAt > $1.createdAt }
    }
}

enum DayEntry {
    case meal(Meal)
    case burn(Burn)

    var createdAt: String {
        switch self {
        case .meal(let m): m.createdAt
        case .burn(let b): b.createdAt
        }
    }

    var id: String {
        switch self {
        case .meal(let m): "meal-\(m.id ?? UUID().uuidString)"
        case .burn(let b): "burn-\(b.id ?? UUID().uuidString)"
        }
    }
}
