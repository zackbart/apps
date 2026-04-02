import SwiftUI

struct HistoryView: View {
    @Environment(AuthService.self) private var auth
    @Environment(MealService.self) private var mealService
    @Environment(BurnService.self) private var burnService
    @Environment(BudgetService.self) private var budgetService
    @Environment(NavigationState.self) private var navigationState

    var body: some View {
        NavigationStack {
            Group {
                if mealService.allMeals.isEmpty && burnService.allBurns.isEmpty && budgetService.dailyBudgets.isEmpty {
                    emptyState
                } else {
                    dayList
                }
            }
            .navigationTitle("History")
            .alert("Delete Error", isPresented: Binding(
                get: { mealService.deleteError != nil },
                set: { if !$0 { mealService.deleteError = nil } }
            )) {
                Button("OK") { mealService.deleteError = nil }
            } message: {
                Text(mealService.deleteError ?? "")
            }
        }
    }

    private var emptyState: some View {
        ContentUnavailableView {
            Label("No activity yet", systemImage: "fork.knife")
        } description: {
            Text("Log your first meal to get started.")
        }
    }

    private var dayList: some View {
        let groups = groupedByDay()

        return ScrollView {
            LazyVStack(spacing: Spacing.lg) {
                ForEach(groups, id: \.date) { group in
                    DaySection(
                        group: group,
                        onEditMeal: { mealId, prompt in
                            guard let token = try? await auth.getIDToken() else { return }
                            try await mealService.editMeal(mealId: mealId, prompt: prompt, idToken: token)
                        },
                        onDeleteMeal: { mealId in
                            Task {
                                guard let token = try? await auth.getIDToken() else { return }
                                await mealService.deleteMeal(mealId: mealId, idToken: token)
                            }
                        },
                        onLogAgainMeal: { mealId in
                            Task {
                                guard let token = try? await auth.getIDToken() else { return }
                                let success = await mealService.relogMeal(mealId: mealId, idToken: token)
                                if success {
                                    navigationState.selectedTab = "today"
                                }
                            }
                        }
                    )
                }
            }
            .padding(.vertical, Spacing.md)
        }
        .animation(.smooth, value: mealService.allMeals.count)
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

        // Seed days from budget data (e.g. days with only health activity, no meals/burns)
        let budgetFormatter = DateFormatter()
        budgetFormatter.dateFormat = "yyyy-MM-dd"
        budgetFormatter.timeZone = .current
        for dateKey in budgetService.dailyBudgets.keys {
            if let date = budgetFormatter.date(from: dateKey) {
                let day = Calendar.current.startOfDay(for: date)
                if dayMap[day] == nil {
                    dayMap[day] = DayGroup(date: day)
                }
            }
        }

        // Attach budget data from stored snapshots
        for key in dayMap.keys {
            dayMap[key]!.budget = budgetService.budget(for: key)
        }

        return dayMap.values.sorted { $0.date > $1.date }
    }
}

struct DayGroup {
    let date: Date
    var meals: [Meal] = []
    var burns: [Burn] = []
    var budget: Int? = nil

    var consumedCalories: Int { meals.reduce(0) { $0 + $1.calories } }
    var burnedCalories: Int { burns.reduce(0) { $0 + $1.calories } }
    var totalProtein: Int { meals.reduce(0) { $0 + $1.proteinG } }
    var totalCarbs: Int { meals.reduce(0) { $0 + $1.carbsG } }
    var totalFat: Int { meals.reduce(0) { $0 + $1.fatG } }

    /// Remaining calories if budget is known
    var remaining: Int? {
        guard let budget else { return nil }
        return budget - consumedCalories
    }

    /// Combined and sorted by time, newest first
    var entries: [DayEntry] {
        let mealEntries = meals.map { DayEntry.meal($0) }
        let burnEntries = burns.map { DayEntry.burn($0) }
        return (mealEntries + burnEntries).sorted { $0.createdAt > $1.createdAt }
    }
}

#Preview("With Data") {
    HistoryView()
        .previewEnvironment()
}

#Preview("Empty") {
    HistoryView()
        .environment(AuthService.preview)
        .environment(MealService.previewEmpty)
        .environment(BurnService())
        .environment(BudgetService.preview)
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
        case .meal(let m): "meal-\(m.id ?? m.createdAt)"
        case .burn(let b): "burn-\(b.id ?? b.createdAt)"
        }
    }
}
