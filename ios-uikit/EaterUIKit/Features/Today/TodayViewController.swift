import UIKit
import PhotosUI
import UniformTypeIdentifiers

final class TodayViewController: UIViewController {
    private let store = AppStore.shared
    private let scrollView = UIScrollView()
    private let contentStack = UIStackView()
    private let caloriesLabel = UILabel.eater(text: "0", size: 46, weight: .heavy)
    private let budgetCaption = UILabel.eater(text: "No budget yet", size: 14, weight: .semibold, color: EaterTheme.secondary)
    private let budgetBar = BudgetBarView()
    private let macroStack = UIStackView()
    private let photoView = UIImageView()
    private let photoPrompt = UIStackView()
    private let textView = UITextView()
    private let logButton = UIButton(type: .system)
    private let recentStack = UIStackView()
    private let activity = UIActivityIndicatorView(style: .medium)
    private var selectedImage: UIImage?
    private nonisolated(unsafe) var observer: NSObjectProtocol?

    override func viewDidLoad() {
        super.viewDidLoad()
        title = "Today"
        navigationController?.navigationBar.prefersLargeTitles = true
        buildView()
        observer = NotificationCenter.default.addObserver(forName: .eaterDataChanged, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.render(animated: true) }
        }
        render(animated: false)
        refreshControl()
    }

    deinit { if let observer { NotificationCenter.default.removeObserver(observer) } }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        Task { await ForegroundHealthRefresh.run() }
    }

    private func buildView() {
        let background = WarmBackgroundView()
        view.addSubview(background)
        background.pinEdges(to: view)

        scrollView.keyboardDismissMode = .interactive
        view.addSubview(scrollView)
        scrollView.pinEdges(to: view)
        contentStack.axis = .vertical
        contentStack.spacing = 18
        scrollView.addSubview(contentStack)
        contentStack.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            contentStack.topAnchor.constraint(equalTo: scrollView.contentLayoutGuide.topAnchor, constant: 12),
            contentStack.leadingAnchor.constraint(equalTo: scrollView.frameLayoutGuide.leadingAnchor, constant: 16),
            contentStack.trailingAnchor.constraint(equalTo: scrollView.frameLayoutGuide.trailingAnchor, constant: -16),
            contentStack.bottomAnchor.constraint(equalTo: scrollView.contentLayoutGuide.bottomAnchor, constant: -28),
        ])

        contentStack.addArrangedSubview(makeGreeting())
        contentStack.addArrangedSubview(makeSummaryCard())
        contentStack.addArrangedSubview(makeComposerCard())
        contentStack.addArrangedSubview(makeRecentCard())
    }

    private func makeGreeting() -> UILabel {
        let hour = Calendar.current.component(.hour, from: .now)
        let greeting = switch hour {
        case 5..<12: "Good morning"
        case 12..<17: "Good afternoon"
        case 17..<22: "Good evening"
        default: "Late-night bite?"
        }
        return UILabel.eater(text: greeting, size: 20, weight: .bold)
    }

    private func makeSummaryCard() -> UIView {
        let card = CardView()
        let eyebrow = UILabel.eater(text: "TODAY’S PLATE", size: 11, weight: .bold, color: EaterTheme.forest)
        eyebrow.letterSpacing(1.2)
        let unit = UILabel.eater(text: " kcal eaten", size: 16, weight: .semibold, color: EaterTheme.secondary)
        let numberRow = UIStackView(arrangedSubviews: [caloriesLabel, unit, UIView()])
        numberRow.axis = .horizontal
        numberRow.alignment = .lastBaseline
        numberRow.spacing = 2
        budgetBar.heightAnchor.constraint(equalToConstant: 14).isActive = true
        macroStack.axis = .horizontal
        macroStack.distribution = .fillEqually
        macroStack.spacing = 8
        let stack = UIStackView(arrangedSubviews: [eyebrow, numberRow, budgetBar, budgetCaption, macroStack])
        stack.axis = .vertical
        stack.spacing = 12
        stack.setCustomSpacing(4, after: numberRow)
        card.addSubview(stack)
        stack.pinEdges(to: card, insets: UIEdgeInsets(top: 20, left: 20, bottom: 20, right: 20))
        return card
    }

    private func makeComposerCard() -> UIView {
        let card = CardView()
        let heading = UILabel.eater(text: "What did you eat?", size: 18, weight: .bold)
        let hint = UILabel.eater(text: "A photo, a few words, or both.", size: 13, color: EaterTheme.secondary)

        photoView.contentMode = .scaleAspectFill
        photoView.clipsToBounds = true
        photoView.layer.cornerRadius = 17
        photoView.layer.cornerCurve = .continuous
        photoView.backgroundColor = EaterTheme.muted
        photoView.isUserInteractionEnabled = true
        photoView.heightAnchor.constraint(equalToConstant: 154).isActive = true
        photoView.addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(choosePhoto)))
        let icon = UIImageView(image: UIImage(systemName: "camera.fill"))
        icon.tintColor = EaterTheme.forest
        icon.contentMode = .scaleAspectFit
        icon.heightAnchor.constraint(equalToConstant: 28).isActive = true
        let promptLabel = UILabel.eater(text: "Snap your meal", size: 15, weight: .bold, color: EaterTheme.forest)
        photoPrompt.axis = .vertical
        photoPrompt.spacing = 7
        photoPrompt.alignment = .center
        photoPrompt.addArrangedSubview(icon)
        photoPrompt.addArrangedSubview(promptLabel)
        photoView.addSubview(photoPrompt)
        photoPrompt.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            photoPrompt.centerXAnchor.constraint(equalTo: photoView.centerXAnchor),
            photoPrompt.centerYAnchor.constraint(equalTo: photoView.centerYAnchor),
        ])

        textView.font = EaterTheme.font(16)
        textView.textColor = EaterTheme.ink
        textView.backgroundColor = EaterTheme.muted.withAlphaComponent(0.7)
        textView.layer.cornerRadius = 15
        textView.layer.cornerCurve = .continuous
        textView.textContainerInset = UIEdgeInsets(top: 13, left: 12, bottom: 13, right: 12)
        textView.heightAnchor.constraint(greaterThanOrEqualToConstant: 84).isActive = true
        textView.accessibilityLabel = "Meal description"
        textView.accessibilityIdentifier = "mealDescriptionTextView"
#if DEBUG
        textView.text = ProcessInfo.processInfo.environment["EATER_DEBUG_MEAL_DESCRIPTION"] ?? ""
#endif

        logButton.configuration = .eaterPrimary("Log meal", image: UIImage(systemName: "sparkles"))
        logButton.addTarget(self, action: #selector(logMeal), for: .touchUpInside)
        activity.hidesWhenStopped = true
        let buttonRow = UIStackView(arrangedSubviews: [logButton, activity])
        buttonRow.axis = .horizontal
        buttonRow.spacing = 12
        buttonRow.alignment = .center

        let stack = UIStackView(arrangedSubviews: [heading, hint, photoView, textView, buttonRow])
        stack.axis = .vertical
        stack.spacing = 12
        stack.setCustomSpacing(4, after: heading)
        card.addSubview(stack)
        stack.pinEdges(to: card, insets: UIEdgeInsets(top: 20, left: 20, bottom: 20, right: 20))
        return card
    }

    private func makeRecentCard() -> UIView {
        let card = CardView()
        let heading = UILabel.eater(text: "Log again", size: 17, weight: .bold)
        let caption = UILabel.eater(text: "Your recent repeats", size: 12, color: EaterTheme.secondary)
        recentStack.axis = .vertical
        recentStack.spacing = 8
        let stack = UIStackView(arrangedSubviews: [heading, caption, recentStack])
        stack.axis = .vertical
        stack.spacing = 8
        stack.setCustomSpacing(2, after: heading)
        card.addSubview(stack)
        stack.pinEdges(to: card, insets: UIEdgeInsets(top: 18, left: 18, bottom: 18, right: 18))
        return card
    }

    private func render(animated: Bool) {
        let today = store.today
        let budget = store.budget.budget
        caloriesLabel.text = Int(today.calories.rounded()).formatted()
        if let budget {
            let remaining = Int((budget - today.calories).rounded())
            budgetCaption.text = remaining >= 0
                ? "\(remaining.formatted()) left · \(Int(budget).formatted()) daily budget"
                : "\((-remaining).formatted()) over · \(Int(budget).formatted()) daily budget"
            budgetCaption.textColor = remaining >= 0 ? EaterTheme.secondary : EaterTheme.coral
            budgetBar.set(consumed: today.calories, budget: budget, animated: animated)
        } else {
            budgetCaption.text = "Add weight, height, birth date, and sex in Apple Health, then sync"
            budgetCaption.textColor = EaterTheme.secondary
            budgetBar.set(consumed: today.calories, budget: 0, animated: animated)
        }
        view.layoutIfNeeded()

        macroStack.arrangedSubviews.forEach { $0.removeFromSuperview() }
        macroStack.addArrangedSubview(macroChip("Protein", value: today.proteinG, color: EaterTheme.protein))
        macroStack.addArrangedSubview(macroChip("Carbs", value: today.carbsG, color: EaterTheme.carbs))
        macroStack.addArrangedSubview(macroChip("Fat", value: today.fatG, color: EaterTheme.fat))

        recentStack.arrangedSubviews.forEach { $0.removeFromSuperview() }
        var names = Set<String>()
        let recent = store.meals.filter { names.insert($0.name.lowercased()).inserted }.prefix(3)
        if recent.isEmpty {
            recentStack.addArrangedSubview(UILabel.eater(text: "Your repeat meals will appear here.", size: 14, color: EaterTheme.secondary))
        } else {
            for meal in recent {
                var config = UIButton.Configuration.gray()
                config.title = meal.name
                config.subtitle = "\(Int(meal.calories.rounded())) kcal"
                config.image = UIImage(systemName: "arrow.clockwise")
                config.imagePadding = 10
                config.baseForegroundColor = EaterTheme.ink
                config.background.backgroundColor = EaterTheme.muted.withAlphaComponent(0.6)
                config.cornerStyle = .large
                let button = UIButton(configuration: config)
                button.contentHorizontalAlignment = .leading
                button.addAction(UIAction { [weak self] _ in self?.relog(meal) }, for: .touchUpInside)
                recentStack.addArrangedSubview(button)
            }
        }
    }

    private func macroChip(_ title: String, value: Double, color: UIColor) -> UIView {
        let number = UILabel.eater(text: "\(Int(value.rounded()))g", size: 16, weight: .bold, color: color)
        number.textAlignment = .center
        let label = UILabel.eater(text: title, size: 10, weight: .semibold, color: color.withAlphaComponent(0.85))
        label.textAlignment = .center
        let stack = UIStackView(arrangedSubviews: [number, label])
        stack.axis = .vertical
        stack.spacing = 1
        stack.backgroundColor = color.withAlphaComponent(0.11)
        stack.layer.cornerRadius = 14
        stack.layer.cornerCurve = .continuous
        stack.isLayoutMarginsRelativeArrangement = true
        stack.layoutMargins = UIEdgeInsets(top: 9, left: 5, bottom: 9, right: 5)
        return stack
    }

    private func refreshControl() {
        let refresh = UIRefreshControl()
        refresh.tintColor = EaterTheme.forest
        refresh.addAction(UIAction { [weak refresh] _ in
            Task {
                await ForegroundHealthRefresh.run(forceHealth: true)
                refresh?.endRefreshing()
            }
        }, for: .valueChanged)
        scrollView.refreshControl = refresh
    }

    @objc private func choosePhoto() {
        let sheet = UIAlertController(title: "Add a meal photo", message: nil, preferredStyle: .actionSheet)
        if UIImagePickerController.isSourceTypeAvailable(.camera) {
            sheet.addAction(UIAlertAction(title: "Take Photo", style: .default) { [weak self] _ in self?.showCamera() })
        }
        sheet.addAction(UIAlertAction(title: "Choose Photo", style: .default) { [weak self] _ in self?.showLibrary() })
        if selectedImage != nil {
            sheet.addAction(UIAlertAction(title: "Remove Photo", style: .destructive) { [weak self] _ in self?.setImage(nil) })
        }
        sheet.addAction(UIAlertAction(title: "Cancel", style: .cancel))
        sheet.popoverPresentationController?.sourceView = photoView
        present(sheet, animated: true)
    }

    private func showLibrary() {
        var configuration = PHPickerConfiguration(photoLibrary: .shared())
        configuration.filter = .images
        configuration.selectionLimit = 1
        let picker = PHPickerViewController(configuration: configuration)
        picker.delegate = self
        present(picker, animated: true)
    }

    private func showCamera() {
        let picker = UIImagePickerController()
        picker.sourceType = .camera
        picker.delegate = self
        present(picker, animated: true)
    }

    private func setImage(_ image: UIImage?) {
        selectedImage = image?.resized(maxDimension: 1600)
        photoView.image = selectedImage
        photoPrompt.isHidden = selectedImage != nil
    }

    @objc private func logMeal() {
        let description = textView.text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard selectedImage != nil || !description.isEmpty else {
            showMessage("Add a photo or describe the meal")
            return
        }
        setLoading(true)
        let imageData = selectedImage?.jpegData(compressionQuality: 0.76)
        let request = MealDraftRequest(
            imageBase64: imageData?.base64EncodedString(),
            mimeType: imageData == nil ? nil : "image/jpeg",
            description: description,
            consumedAt: ISO8601DateFormatter().string(from: .now),
            mealType: nil
        )
        Task {
            defer { setLoading(false) }
            do {
                let response: MealDraftResponse = try await store.api.send("/meals/drafts", body: request, timeout: 90)
                if response.status == .saved {
                    clearComposer()
                    try await store.refreshToday()
                    Feedback.success()
                    showMessage("Meal logged", message: "\(response.name) · \(Int(response.calories.rounded())) kcal")
                } else if let draftId = response.draftId {
                    let controller = ClarificationViewController(response: response, draftId: draftId) { [weak self] saved in
                        guard let self else { return }
                        if saved {
                            self.clearComposer()
                            Task { try? await self.store.refreshToday() }
                        }
                    }
                    present(UINavigationController(rootViewController: controller), animated: true)
                }
            } catch { showError(error) }
        }
    }

    private func relog(_ meal: Meal) {
        Feedback.tap()
        Task {
            do {
                let _: Meal = try await store.api.sendWithoutBody("/meals/relog/\(meal.id)")
                try await store.refreshToday()
                Feedback.success()
            } catch { showError(error) }
        }
    }

    private func setLoading(_ loading: Bool) {
        logButton.isEnabled = !loading
        loading ? activity.startAnimating() : activity.stopAnimating()
        textView.isEditable = !loading
    }

    private func clearComposer() {
        textView.text = ""
        setImage(nil)
    }
}

extension TodayViewController: PHPickerViewControllerDelegate, UIImagePickerControllerDelegate, UINavigationControllerDelegate {
    func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
        picker.dismiss(animated: true)
        guard let provider = results.first?.itemProvider else { return }
        provider.loadDataRepresentation(forTypeIdentifier: UTType.image.identifier) { [weak self] data, _ in
            guard let data else { return }
            Task { @MainActor in self?.setImage(UIImage(data: data)) }
        }
    }

    func imagePickerController(_ picker: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
        setImage(info[.originalImage] as? UIImage)
        picker.dismiss(animated: true)
    }

    func imagePickerControllerDidCancel(_ picker: UIImagePickerController) { picker.dismiss(animated: true) }
}

private extension UIImage {
    func resized(maxDimension: CGFloat) -> UIImage {
        let largest = max(size.width, size.height)
        guard largest > maxDimension else { return self }
        let scale = maxDimension / largest
        let target = CGSize(width: size.width * scale, height: size.height * scale)
        return UIGraphicsImageRenderer(size: target).image { _ in draw(in: CGRect(origin: .zero, size: target)) }
    }
}

private extension UILabel {
    func letterSpacing(_ value: CGFloat) {
        guard let text else { return }
        attributedText = NSAttributedString(string: text, attributes: [.kern: value])
    }
}
