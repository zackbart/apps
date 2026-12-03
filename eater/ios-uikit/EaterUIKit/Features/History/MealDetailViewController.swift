import UIKit

final class MealDetailViewController: UIViewController {
    private var meal: Meal
    private let stack = UIStackView()

    init(meal: Meal) {
        self.meal = meal
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override func viewDidLoad() {
        super.viewDidLoad()
        title = "Meal"
        navigationItem.largeTitleDisplayMode = .never
        navigationItem.rightBarButtonItem = UIBarButtonItem(title: "Edit", primaryAction: UIAction { [weak self] _ in self?.showEditMenu() })
        buildView()
        render()
    }

    private func buildView() {
        let background = WarmBackgroundView()
        view.addSubview(background)
        background.pinEdges(to: view)
        let scroll = UIScrollView()
        scroll.contentInsetAdjustmentBehavior = .never
        view.addSubview(scroll)
        scroll.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            scroll.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            scroll.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            scroll.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            scroll.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor),
        ])
        stack.axis = .vertical
        stack.spacing = 16
        scroll.addSubview(stack)
        stack.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            stack.topAnchor.constraint(equalTo: scroll.contentLayoutGuide.topAnchor, constant: 18),
            stack.leadingAnchor.constraint(equalTo: scroll.frameLayoutGuide.leadingAnchor, constant: 16),
            stack.trailingAnchor.constraint(equalTo: scroll.frameLayoutGuide.trailingAnchor, constant: -16),
            stack.bottomAnchor.constraint(equalTo: scroll.contentLayoutGuide.bottomAnchor, constant: -24),
        ])
    }

    private func render() {
        stack.arrangedSubviews.forEach { $0.removeFromSuperview() }
        let hero = CardView()
        let name = UILabel.eater(text: meal.name, size: 26, weight: .heavy)
        let total = UILabel.eater(text: "\(Int(meal.calories.rounded())) kcal", size: 18, weight: .bold, color: EaterTheme.forest)
        let date = UILabel.eater(text: meal.consumedDateValue.formatted(date: .abbreviated, time: .shortened), size: 13, color: EaterTheme.secondary)
        let macros = UILabel.eater(
            text: "Protein \(Int(meal.proteinG))g   Carbs \(Int(meal.carbsG))g   Fat \(Int(meal.fatG))g",
            size: 13,
            weight: .semibold,
            color: EaterTheme.secondary
        )
        let heroStack = UIStackView(arrangedSubviews: [name, total, macros, date])
        heroStack.axis = .vertical
        heroStack.spacing = 6
        hero.addSubview(heroStack)
        heroStack.pinEdges(to: hero, insets: UIEdgeInsets(top: 20, left: 20, bottom: 20, right: 20))
        stack.addArrangedSubview(hero)

        if !meal.items.isEmpty {
            let itemsCard = CardView()
            let itemsStack = UIStackView()
            itemsStack.axis = .vertical
            itemsStack.spacing = 12
            itemsStack.addArrangedSubview(UILabel.eater(text: "What’s in it", size: 17, weight: .bold))
            for item in meal.items {
                let title = UILabel.eater(text: item.name, size: 15, weight: .bold)
                let detail = UILabel.eater(text: "\(item.quantity) · \(Int(item.calories.rounded())) kcal", size: 12, color: EaterTheme.secondary)
                let row = UIStackView(arrangedSubviews: [UIStackView(arrangedSubviews: [title, detail]), UIView()])
                (row.arrangedSubviews.first as? UIStackView)?.axis = .vertical
                row.axis = .horizontal
                itemsStack.addArrangedSubview(row)
            }
            itemsCard.addSubview(itemsStack)
            itemsStack.pinEdges(to: itemsCard, insets: UIEdgeInsets(top: 18, left: 18, bottom: 18, right: 18))
            stack.addArrangedSubview(itemsCard)
        }
    }

    private func showEditMenu() {
        let sheet = UIAlertController(title: "Edit meal", message: nil, preferredStyle: .actionSheet)
        sheet.addAction(UIAlertAction(title: "Correct with a prompt", style: .default) { [weak self] _ in self?.promptCorrection() })
        sheet.addAction(UIAlertAction(title: "Rename", style: .default) { [weak self] _ in self?.rename() })
        sheet.addAction(UIAlertAction(title: "Change meal type", style: .default) { [weak self] _ in self?.changeType() })
        sheet.addAction(UIAlertAction(title: "Cancel", style: .cancel))
        sheet.popoverPresentationController?.barButtonItem = navigationItem.rightBarButtonItem
        present(sheet, animated: true)
    }

    private func promptCorrection() {
        textAlert(title: "Correct this meal", message: "Example: the rice was half a cup", placeholder: "What should change?") { [weak self] value in
            guard let self else { return }
            Task {
                do {
                    meal = try await AppStore.shared.api.send("/meals/\(meal.id)/edit", body: EditMealRequest(prompt: value), timeout: 90)
                    try await AppStore.shared.refreshHistory()
                    render()
                    Feedback.success()
                } catch { showError(error) }
            }
        }
    }

    private func rename() {
        textAlert(title: "Rename meal", message: nil, placeholder: meal.name) { [weak self] value in
            self?.patch(PatchMealRequest(name: value, consumedAt: nil, mealType: nil))
        }
    }

    private func changeType() {
        let sheet = UIAlertController(title: "Meal type", message: nil, preferredStyle: .actionSheet)
        for type in ["breakfast", "lunch", "dinner", "snack"] {
            sheet.addAction(UIAlertAction(title: type.capitalized, style: .default) { [weak self] _ in
                self?.patch(PatchMealRequest(name: nil, consumedAt: nil, mealType: type))
            })
        }
        sheet.addAction(UIAlertAction(title: "Cancel", style: .cancel))
        present(sheet, animated: true)
    }

    private func patch(_ request: PatchMealRequest) {
        Task {
            do {
                meal = try await AppStore.shared.api.send("/meals/\(meal.id)", method: "PATCH", body: request)
                try await AppStore.shared.refreshHistory()
                render()
                Feedback.success()
            } catch { showError(error) }
        }
    }

    private func textAlert(title: String, message: String?, placeholder: String, completion: @escaping (String) -> Void) {
        let alert = UIAlertController(title: title, message: message, preferredStyle: .alert)
        alert.addTextField { $0.placeholder = placeholder }
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel))
        alert.addAction(UIAlertAction(title: "Save", style: .default) { _ in
            let value = alert.textFields?.first?.text?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            if !value.isEmpty { completion(value) }
        })
        present(alert, animated: true)
    }
}
