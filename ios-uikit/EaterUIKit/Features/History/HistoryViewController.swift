import UIKit

final class HistoryViewController: UITableViewController {
    private let store = AppStore.shared
    private var sections: [(date: String, meals: [Meal])] = []
    private nonisolated(unsafe) var observer: NSObjectProtocol?

    init() { super.init(style: .insetGrouped) }
    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override func viewDidLoad() {
        super.viewDidLoad()
        title = "Meals"
        navigationController?.navigationBar.prefersLargeTitles = true
        tableView.backgroundView = WarmBackgroundView()
        tableView.separatorColor = EaterTheme.border
        tableView.register(UITableViewCell.self, forCellReuseIdentifier: "meal")
        refreshControl = UIRefreshControl()
        refreshControl?.tintColor = EaterTheme.forest
        refreshControl?.addAction(UIAction { [weak self] _ in self?.refresh() }, for: .valueChanged)
        observer = NotificationCenter.default.addObserver(forName: .eaterDataChanged, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.rebuild() }
        }
        rebuild()
    }

    deinit { if let observer { NotificationCenter.default.removeObserver(observer) } }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        Task { try? await store.refreshHistory() }
    }

    private func refresh() {
        Task {
            defer { refreshControl?.endRefreshing() }
            do { try await store.refreshHistory() }
            catch { showError(error) }
        }
    }

    private func rebuild() {
        let grouped = Dictionary(grouping: store.meals, by: \Meal.consumedDate)
        sections = grouped.map { ($0.key, $0.value.sorted { $0.consumedAt > $1.consumedAt }) }.sorted { $0.date > $1.date }
        tableView.reloadData()
        if sections.isEmpty {
            let empty = UIContentUnavailableConfiguration.empty()
            var config = empty
            config.image = UIImage(systemName: "fork.knife")
            config.text = "No meals yet"
            config.secondaryText = "Log your first meal on the Today tab."
            contentUnavailableConfiguration = config
        } else {
            contentUnavailableConfiguration = nil
        }
    }

    override func numberOfSections(in tableView: UITableView) -> Int { sections.count }
    override func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int { sections[section].meals.count }

    override func tableView(_ tableView: UITableView, titleForHeaderInSection section: Int) -> String {
        let value = sections[section]
        let calories = value.meals.reduce(0) { $0 + $1.calories }
        return "\(displayDate(value.date))  ·  \(Int(calories.rounded())) kcal"
    }

    override func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        let cell = tableView.dequeueReusableCell(withIdentifier: "meal", for: indexPath)
        let meal = sections[indexPath.section].meals[indexPath.row]
        var config = cell.defaultContentConfiguration()
        config.text = meal.name
        config.secondaryText = "\(Int(meal.calories.rounded())) kcal  ·  \(meal.mealType?.capitalized ?? displayTime(meal.consumedAt))  ·  P \(Int(meal.proteinG))g  C \(Int(meal.carbsG))g  F \(Int(meal.fatG))g"
        config.textProperties.font = EaterTheme.font(16, weight: .bold)
        config.textProperties.color = EaterTheme.ink
        config.secondaryTextProperties.font = EaterTheme.font(12, weight: .medium)
        config.secondaryTextProperties.color = EaterTheme.secondary
        config.image = UIImage(systemName: symbol(for: meal.mealType))
        config.imageProperties.tintColor = EaterTheme.forest
        cell.contentConfiguration = config
        cell.accessoryType = .disclosureIndicator
        cell.backgroundColor = EaterTheme.card
        return cell
    }

    override func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
        tableView.deselectRow(at: indexPath, animated: true)
        let meal = sections[indexPath.section].meals[indexPath.row]
        navigationController?.pushViewController(MealDetailViewController(meal: meal), animated: true)
    }

    override func tableView(_ tableView: UITableView, trailingSwipeActionsConfigurationForRowAt indexPath: IndexPath) -> UISwipeActionsConfiguration? {
        let meal = sections[indexPath.section].meals[indexPath.row]
        let delete = UIContextualAction(style: .destructive, title: "Delete") { [weak self] _, _, done in
            self?.confirmDelete(meal, completion: done)
        }
        delete.image = UIImage(systemName: "trash")
        let relog = UIContextualAction(style: .normal, title: "Log again") { [weak self] _, _, done in
            self?.relog(meal, completion: done)
        }
        relog.backgroundColor = EaterTheme.forest
        relog.image = UIImage(systemName: "arrow.clockwise")
        return UISwipeActionsConfiguration(actions: [delete, relog])
    }

    private func confirmDelete(_ meal: Meal, completion: @escaping (Bool) -> Void) {
        let alert = UIAlertController(title: "Delete \(meal.name)?", message: "This cannot be undone.", preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completion(false) })
        alert.addAction(UIAlertAction(title: "Delete", style: .destructive) { [weak self] _ in
            Task {
                do {
                    let _: MutationResponse = try await self?.store.api.sendWithoutBody("/meals/\(meal.id)", method: "DELETE") ?? MutationResponse(deleted: nil, disconnected: nil, updated: nil, synced: nil)
                    try await self?.store.refreshHistory()
                    completion(true)
                } catch { completion(false); self?.showError(error) }
            }
        })
        present(alert, animated: true)
    }

    private func relog(_ meal: Meal, completion: @escaping (Bool) -> Void) {
        Task {
            do {
                let _: Meal = try await store.api.sendWithoutBody("/meals/relog/\(meal.id)")
                try await store.refreshHistory()
                Feedback.success()
                completion(true)
            } catch { completion(false); showError(error) }
        }
    }

    private func displayDate(_ value: String) -> String {
        let formatter = DateFormatter()
        formatter.dateFormat = "yyyy-MM-dd"
        guard let date = formatter.date(from: value) else { return value }
        if Calendar.current.isDateInToday(date) { return "Today" }
        formatter.dateStyle = .medium
        formatter.timeStyle = .none
        return formatter.string(from: date)
    }

    private func displayTime(_ value: String) -> String {
        guard let date = ISO8601DateFormatter().date(from: value) else { return "Meal" }
        return date.formatted(date: .omitted, time: .shortened)
    }

    private func symbol(for mealType: String?) -> String {
        switch mealType {
        case "breakfast": "sunrise.fill"
        case "lunch": "sun.max.fill"
        case "dinner": "moon.stars.fill"
        case "snack": "carrot.fill"
        default: "fork.knife"
        }
    }
}
