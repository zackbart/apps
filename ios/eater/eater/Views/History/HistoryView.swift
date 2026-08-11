import SwiftUI

struct HistoryView: View {
    @Environment(AuthService.self) private var auth
    @Environment(MealService.self) private var mealService
    @Environment(BudgetService.self) private var budgetService
    @Environment(NavigationState.self) private var navigationState

    @State private var isHistoryExpanded = false
    /// Day groups are rebuilt when the underlying data changes, not on every body
    /// evaluation — grouping walks the whole history and parses timestamps.
    @State private var todayGroup = DayGroup(date: Calendar.current.startOfDay(for: Date()))
    @State private var priorGroups: [DayGroup] = []
    @State private var hasData = false

    var body: some View {
        NavigationStack {
            Group {
                if !hasData {
                    emptyState
                } else {
                    dayList
                }
            }
            .navigationTitle("Meals")
            .onChange(of: mealService.revision, initial: true) { _, _ in rebuildGroups() }
            .onChange(of: budgetService.dailyBudgets) { _, _ in rebuildGroups() }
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
        ScrollView {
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
        .refreshable { await refresh() }
        .animation(.smooth, value: mealService.revision)
    }

    private func refresh() async {
        async let meals: Void = mealService.refreshMeals(force: true)
        async let budgets: Void = budgetService.refresh(force: true)
        _ = await (meals, budgets)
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
            onApplyMealEdits: { mealId, consumedAt, prompt in
                guard let token = try? await auth.getIDToken() else { return }
                try await mealService.applyEdits(
                    mealId: mealId, consumedAt: consumedAt, prompt: prompt, idToken: token
                )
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

    /// Only reads the "yyyy-MM-dd" budget keys — kept static so grouping doesn't
    /// allocate a DateFormatter per rebuild.
    private static let budgetKeyFormatter: DateFormatter = {
        let formatter = DateFormatter()
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "yyyy-MM-dd"
        return formatter
    }()

    private func rebuildGroups() {
        hasData = !mealService.allMeals.isEmpty || !budgetService.dailyBudgets.isEmpty

        var mealsByDay: [Date: [Meal]] = [:]
        for meal in mealService.allMeals {
            mealsByDay[meal.day, default: []].append(meal)
        }

        // Seed days from budget data (e.g. days with only health activity, no meals)
        let formatter = Self.budgetKeyFormatter
        formatter.timeZone = .current
        for dateKey in budgetService.dailyBudgets.keys {
            guard let date = formatter.date(from: dateKey) else { continue }
            let day = Calendar.current.startOfDay(for: date)
            if mealsByDay[day] == nil { mealsByDay[day] = [] }
        }

        let groups = mealsByDay
            .map { DayGroup(date: $0.key, meals: $0.value, budget: budgetService.budget(for: $0.key)) }
            .sorted { $0.date > $1.date }

        let today = Calendar.current.startOfDay(for: Date())
        // Prefer the real today group so today's meals are never dropped; synthesize
        // an empty one only as a fallback so the today section always renders.
        todayGroup = groups.first { $0.date == today }
            ?? DayGroup(date: today, budget: budgetService.budget(for: today))
        // Everything that isn't today (uses != so future/clock-skew rows still show).
        priorGroups = groups.filter { $0.date != today }
    }
}

/// One day's meals with its totals and display order resolved up front — the values
/// are read several times per row, so they're computed once at construction.
struct DayGroup {
    let date: Date
    let meals: [Meal]
    let budget: Int?
    /// Sorted by when the meal was eaten, newest first
    let entries: [DayEntry]
    let consumedCalories: Int
    let totalProtein: Int
    let totalCarbs: Int
    let totalFat: Int

    init(date: Date, meals: [Meal] = [], budget: Int? = nil) {
        self.date = date
        self.meals = meals
        self.budget = budget
        self.entries = meals.map { DayEntry.meal($0) }.sorted { $0.timestamp > $1.timestamp }

        var calories = 0, protein = 0, carbs = 0, fat = 0
        for meal in meals {
            calories += meal.calories
            protein += meal.proteinG
            carbs += meal.carbsG
            fat += meal.fatG
        }
        self.consumedCalories = calories
        self.totalProtein = protein
        self.totalCarbs = carbs
        self.totalFat = fat
    }

    /// Remaining calories if budget is known
    var remaining: Int? {
        guard let budget else { return nil }
        return budget - consumedCalories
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

    /// When the meal was eaten (falls back to when it was logged).
    var timestamp: String {
        switch self {
        case .meal(let m): m.timestamp
        }
    }

    var id: String {
        switch self {
        case .meal(let m): "meal-\(m.id ?? m.timestamp)"
        }
    }
}
