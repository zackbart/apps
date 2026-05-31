import SwiftUI

struct HistoryView: View {
    @Environment(AuthService.self) private var auth
    @Environment(MealService.self) private var mealService
    @Environment(BudgetService.self) private var budgetService
    @Environment(NavigationState.self) private var navigationState

    @State private var isHistoryExpanded = false

    var body: some View {
        NavigationStack {
            Group {
                if mealService.allMeals.isEmpty && budgetService.dailyBudgets.isEmpty {
                    emptyState
                } else {
                    dayList
                }
            }
            .navigationTitle("Meals")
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
        let today = Calendar.current.startOfDay(for: Date())
        // Prefer the real today group so today's meals are never dropped; synthesize
        // an empty one only as a fallback so the today section always renders.
        let todayGroup = groups.first { $0.date == today }
            ?? DayGroup(date: today, budget: budgetService.budget(for: today))
        // Everything that isn't today (uses != so future/clock-skew rows still show).
        let priorGroups = groups.filter { $0.date != today }

        return ScrollView {
            LazyVStack(spacing: Spacing.lg) {
                todaySection(todayGroup)

                if !priorGroups.isEmpty {
                    Divider()
                        .padding(.horizontal)
                    historySection(priorGroups)
                }
            }
            .padding(.vertical, Spacing.md)
        }
        .animation(.smooth, value: mealService.allMeals.count)
    }

    // MARK: - Today

    @ViewBuilder
    private func todaySection(_ group: DayGroup) -> some View {
        VStack(alignment: .leading, spacing: Spacing.sm) {
            // "TODAY" eyebrow — the section's label, so the card hides its own.
            HStack(spacing: Spacing.xs) {
                Circle()
                    .fill(Color.brand)
                    .frame(width: 7, height: 7)
                Text("TODAY")
                    .font(.caption)
                    .fontWeight(.bold)
                    .kerning(0.6)
                    .foregroundStyle(.brand)
            }
            .padding(.horizontal, Spacing.md)

            if group.entries.isEmpty {
                emptyTodayCard
            } else {
                daySection(for: group, hideDayLabel: true)
            }
        }
    }

    private var emptyTodayCard: some View {
        HStack(spacing: Spacing.sm) {
            Image(systemName: "fork.knife")
                .foregroundStyle(.brand)
            Text("No meals logged yet today — snap one on the Today tab.")
                .font(.subheadline)
                .foregroundStyle(.secondary)
            Spacer(minLength: 0)
        }
        .padding(Spacing.md)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(.regularMaterial, in: RoundedRectangle(cornerRadius: CornerRadius.md))
        .padding(.horizontal)
    }

    // MARK: - History (collapsible)

    @ViewBuilder
    private func historySection(_ groups: [DayGroup]) -> some View {
        VStack(spacing: Spacing.lg) {
            Button {
                withAnimation(.snappy(duration: 0.25)) {
                    isHistoryExpanded.toggle()
                }
            } label: {
                HStack(spacing: Spacing.sm) {
                    Image(systemName: "clock.arrow.circlepath")
                        .font(.subheadline)
                        .foregroundStyle(.brand)
                    Text("History")
                        .font(.body)
                        .fontWeight(.medium)
                        .foregroundStyle(.primary)
                    Spacer()
                    Text("\(groups.count) day\(groups.count == 1 ? "" : "s")")
                        .font(.caption)
                        .fontWeight(.semibold)
                        .foregroundStyle(.secondary)
                    Image(systemName: "chevron.down")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .rotationEffect(.degrees(isHistoryExpanded ? -180 : 0))
                }
                .padding(.horizontal, Spacing.md)
                .padding(.vertical, Spacing.md)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .background(.regularMaterial, in: RoundedRectangle(cornerRadius: CornerRadius.md))
            .overlay(
                RoundedRectangle(cornerRadius: CornerRadius.md)
                    .strokeBorder(.primary.opacity(0.06), lineWidth: 1)
            )
            .padding(.horizontal)

            if isHistoryExpanded {
                VStack(spacing: Spacing.lg) {
                    ForEach(groups, id: \.date) { group in
                        daySection(for: group, hideDayLabel: false)
                    }
                }
                .transition(.opacity.combined(with: .move(edge: .top)))
            }
        }
    }

    // MARK: - Shared DaySection wiring

    private func daySection(for group: DayGroup, hideDayLabel: Bool) -> some View {
        DaySection(
            group: group,
            hideDayLabel: hideDayLabel,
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

        // Seed days from budget data (e.g. days with only health activity, no meals)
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
    var budget: Int? = nil

    var consumedCalories: Int { meals.reduce(0) { $0 + $1.calories } }
    var totalProtein: Int { meals.reduce(0) { $0 + $1.proteinG } }
    var totalCarbs: Int { meals.reduce(0) { $0 + $1.carbsG } }
    var totalFat: Int { meals.reduce(0) { $0 + $1.fatG } }

    /// Remaining calories if budget is known
    var remaining: Int? {
        guard let budget else { return nil }
        return budget - consumedCalories
    }

    /// Sorted by time, newest first
    var entries: [DayEntry] {
        meals.map { DayEntry.meal($0) }.sorted { $0.createdAt > $1.createdAt }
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
        .environment(BudgetService()) // empty dailyBudgets → exercises ContentUnavailableView
}

enum DayEntry {
    case meal(Meal)

    var createdAt: String {
        switch self {
        case .meal(let m): m.createdAt
        }
    }

    var id: String {
        switch self {
        case .meal(let m): "meal-\(m.id ?? m.createdAt)"
        }
    }
}
