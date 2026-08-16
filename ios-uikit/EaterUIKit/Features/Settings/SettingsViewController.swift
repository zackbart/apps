import UIKit
import FirebaseAuth

final class SettingsViewController: UIViewController {
    private let store = AppStore.shared
    private let scrollView = UIScrollView()
    private let contentStack = UIStackView()
    private let nameField = UITextField()
    private let stepsField = UITextField()
    private let modeControl = UISegmentedControl(items: ["Off", "Ratios", "Grams"])
    private let proteinField = UITextField()
    private let carbsField = UITextField()
    private let fatField = UITextField()
    private let healthTitle = UILabel.eater(size: 16, weight: .bold)
    private let healthCaption = UILabel.eater(size: 13, color: EaterTheme.secondary)
    private let healthButton = UIButton(type: .system)
    private nonisolated(unsafe) var observer: NSObjectProtocol?

    override func viewDidLoad() {
        super.viewDidLoad()
        title = "Settings"
        navigationController?.navigationBar.prefersLargeTitles = true
        buildView()
        observer = NotificationCenter.default.addObserver(forName: .eaterDataChanged, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.render() }
        }
        render()
    }

    deinit { if let observer { NotificationCenter.default.removeObserver(observer) } }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        Task { try? await store.refreshSettings() }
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
            contentStack.bottomAnchor.constraint(equalTo: scrollView.contentLayoutGuide.bottomAnchor, constant: -32),
        ])
        contentStack.addArrangedSubview(accountCard())
        contentStack.addArrangedSubview(planCard())
        contentStack.addArrangedSubview(healthCard())
        contentStack.addArrangedSubview(sessionCard())
    }

    private func accountCard() -> UIView {
        configure(field: nameField, placeholder: "Display name", keyboard: .default)
        nameField.textContentType = .name
        let user = Auth.auth().currentUser
        let accountLabel = user?.isAnonymous == true ? "Temporary debug account" : user?.email ?? ""
        let email = UILabel.eater(text: accountLabel, size: 13, color: EaterTheme.secondary)
        let save = UIButton(type: .system)
        save.configuration = .eaterPrimary("Save name")
        save.addTarget(self, action: #selector(saveName), for: .touchUpInside)
        return card(title: "You", views: [nameField, email, save])
    }

    private func planCard() -> UIView {
        configure(field: stepsField, placeholder: "Daily steps", keyboard: .numberPad)
        configure(field: proteinField, placeholder: "Protein", keyboard: .numberPad)
        configure(field: carbsField, placeholder: "Carbs", keyboard: .numberPad)
        configure(field: fatField, placeholder: "Fat", keyboard: .numberPad)
        modeControl.selectedSegmentIndex = 0
        modeControl.selectedSegmentTintColor = EaterTheme.forest
        modeControl.setTitleTextAttributes([.foregroundColor: UIColor.white, .font: EaterTheme.font(12, weight: .bold)], for: .selected)
        modeControl.addTarget(self, action: #selector(modeChanged), for: .valueChanged)

        let stepsLabel = UILabel.eater(text: "Fallback step goal", size: 12, weight: .semibold, color: EaterTheme.secondary)
        let macrosLabel = UILabel.eater(text: "Macro goals", size: 12, weight: .semibold, color: EaterTheme.secondary)
        let macroFields = UIStackView(arrangedSubviews: [proteinField, carbsField, fatField])
        macroFields.axis = .horizontal
        macroFields.distribution = .fillEqually
        macroFields.spacing = 8
        let save = UIButton(type: .system)
        save.configuration = .eaterPrimary("Save daily plan")
        save.addTarget(self, action: #selector(savePlan), for: .touchUpInside)
        return card(title: "Daily plan", views: [stepsLabel, stepsField, macrosLabel, modeControl, macroFields, save])
    }

    private func healthCard() -> UIView {
        healthCaption.numberOfLines = 0
        healthButton.addTarget(self, action: #selector(toggleHealth), for: .touchUpInside)
        return card(title: "Apple Health", views: [healthTitle, healthCaption, healthButton])
    }

    private func sessionCard() -> UIView {
        let signOut = UIButton(type: .system)
        var config = UIButton.Configuration.gray()
        config.title = "Sign out"
        config.image = UIImage(systemName: "rectangle.portrait.and.arrow.right")
        config.baseForegroundColor = EaterTheme.coral
        config.cornerStyle = .capsule
        config.contentInsets = NSDirectionalEdgeInsets(top: 14, leading: 20, bottom: 14, trailing: 20)
        signOut.configuration = config
        signOut.addTarget(self, action: #selector(confirmSignOut), for: .touchUpInside)
        let version = UILabel.eater(text: "Eater UIKit · API-backed and intentionally small", size: 12, color: EaterTheme.secondary)
        version.textAlignment = .center
        return card(title: "Session", views: [signOut, version])
    }

    private func card(title: String, views: [UIView]) -> UIView {
        let card = CardView()
        let heading = UILabel.eater(text: title, size: 18, weight: .bold)
        let stack = UIStackView(arrangedSubviews: [heading] + views)
        stack.axis = .vertical
        stack.spacing = 12
        card.addSubview(stack)
        stack.pinEdges(to: card, insets: UIEdgeInsets(top: 20, left: 20, bottom: 20, right: 20))
        return card
    }

    private func configure(field: UITextField, placeholder: String, keyboard: UIKeyboardType) {
        field.placeholder = placeholder
        field.font = EaterTheme.font(15)
        field.textColor = EaterTheme.ink
        field.backgroundColor = EaterTheme.muted.withAlphaComponent(0.75)
        field.layer.cornerRadius = 13
        field.layer.cornerCurve = .continuous
        field.keyboardType = keyboard
        field.setLeftPadding(12)
        field.heightAnchor.constraint(equalToConstant: 48).isActive = true
    }

    private func render() {
        guard let settings = store.settings else { return }
        if !nameField.isFirstResponder { nameField.text = settings.displayName ?? Auth.auth().currentUser?.displayName }
        if !stepsField.isFirstResponder { stepsField.text = settings.dailySteps.map { String(Int($0)) } }
        let mode = settings.macroGoalMode == "ratios" || settings.macroGoalMode == "ratio" ? 1 : settings.macroGoalMode == "grams" ? 2 : 0
        modeControl.selectedSegmentIndex = mode
        if !proteinField.isFirstResponder {
            proteinField.text = numberText(mode == 1 ? settings.proteinRatio : settings.proteinGoalG)
            carbsField.text = numberText(mode == 1 ? settings.carbsRatio : settings.carbsGoalG)
            fatField.text = numberText(mode == 1 ? settings.fatRatio : settings.fatGoalG)
        }
        updateMacroPlaceholders()
        let connected = settings.healthSyncEnabled == true
        healthTitle.text = connected ? "Sync enabled" : "Sync disabled"
        healthTitle.textColor = connected ? EaterTheme.success : EaterTheme.ink
        healthCaption.text = connected
            ? "Read only. Eater syncs activity and body details when the app is active. Sync now forces an update."
            : "Read only. Connect active energy, steps, weight, height, birth date, and sex. Eater never writes to Apple Health."
        healthButton.configuration = connected
            ? .eaterPrimary("Sync now", image: UIImage(systemName: "arrow.triangle.2.circlepath"))
            : .eaterPrimary("Connect Apple Health", image: UIImage(systemName: "heart.fill"))
    }

    @objc private func modeChanged() {
        proteinField.text = nil
        carbsField.text = nil
        fatField.text = nil
        updateMacroPlaceholders()
    }

    private func updateMacroPlaceholders() {
        let ratio = modeControl.selectedSegmentIndex == 1
        proteinField.placeholder = ratio ? "Protein %" : "Protein g"
        carbsField.placeholder = ratio ? "Carbs %" : "Carbs g"
        fatField.placeholder = ratio ? "Fat %" : "Fat g"
        let enabled = modeControl.selectedSegmentIndex != 0
        [proteinField, carbsField, fatField].forEach { $0.isEnabled = enabled; $0.alpha = enabled ? 1 : 0.42 }
    }

    @objc private func saveName() {
        let value = nameField.text?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        guard !value.isEmpty else { return }
        let request = SettingsPatchRequest(
            displayName: value, macroGoalMode: nil, proteinGoalG: nil, carbsGoalG: nil, fatGoalG: nil,
            proteinRatio: nil, carbsRatio: nil, fatRatio: nil, timezone: TimeZone.current.identifier,
            healthSyncEnabled: nil, healthKitLastSyncAt: nil
        )
        Task { await saveSettings(request) }
    }

    @objc private func savePlan() {
        Task {
            do {
                if let value = Int(stepsField.text ?? "") {
                    let _: StepSettings = try await store.api.send("/settings/steps", body: StepsRequest(steps: value))
                }
                let mode = ["none", "ratios", "grams"][modeControl.selectedSegmentIndex]
                let p = Int(proteinField.text ?? "")
                let c = Int(carbsField.text ?? "")
                let f = Int(fatField.text ?? "")
                if mode == "ratios", [p, c, f].compactMap({ $0 }).reduce(0, +) != 100 {
                    showMessage("Ratios must total 100%")
                    return
                }
                let request = SettingsPatchRequest(
                    displayName: nil,
                    macroGoalMode: mode,
                    proteinGoalG: mode == "grams" ? p : nil,
                    carbsGoalG: mode == "grams" ? c : nil,
                    fatGoalG: mode == "grams" ? f : nil,
                    proteinRatio: mode == "ratios" ? p : nil,
                    carbsRatio: mode == "ratios" ? c : nil,
                    fatRatio: mode == "ratios" ? f : nil,
                    timezone: TimeZone.current.identifier,
                    healthSyncEnabled: nil,
                    healthKitLastSyncAt: nil
                )
                try await writeSettings(request)
                Feedback.success()
                showMessage("Daily plan saved")
            } catch { showError(error) }
        }
    }

    @objc private func toggleHealth() {
        if store.settings?.healthSyncEnabled == true {
            let sheet = UIAlertController(title: "Apple Health", message: nil, preferredStyle: .actionSheet)
            sheet.addAction(UIAlertAction(title: "Sync now", style: .default) { [weak self] _ in self?.syncHealth() })
            sheet.addAction(UIAlertAction(title: "Disconnect", style: .destructive) { [weak self] _ in self?.confirmDisconnectHealth() })
            sheet.addAction(UIAlertAction(title: "Cancel", style: .cancel))
            sheet.popoverPresentationController?.sourceView = healthButton
            present(sheet, animated: true)
        } else {
            syncHealth()
        }
    }

    private func syncHealth() {
        healthButton.isEnabled = false
        Task {
            defer { healthButton.isEnabled = true }
            do {
                try await HealthSyncService.shared.connectAndSync()
                try await store.refreshSettings()
                Feedback.success()
            } catch { showError(error) }
        }
    }

    private func disconnectHealth() {
        Task {
            do {
                let userId = Auth.auth().currentUser?.uid
                let _: MutationResponse = try await store.api.sendWithoutBody("/health", method: "DELETE")
                if let userId { HealthSyncService.shared.clearLastSync(userId: userId) }
                try await store.refreshSettings()
            } catch { showError(error) }
        }
    }

    private func confirmDisconnectHealth() {
        let alert = UIAlertController(
            title: "Disconnect Apple Health?",
            message: "This removes synced activity and body data from Eater. It does not remove anything from Apple Health.",
            preferredStyle: .alert
        )
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel))
        alert.addAction(UIAlertAction(title: "Disconnect", style: .destructive) { [weak self] _ in
            self?.disconnectHealth()
        })
        present(alert, animated: true)
    }

    @objc private func confirmSignOut() {
        let alert = UIAlertController(title: "Sign out?", message: nil, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel))
        alert.addAction(UIAlertAction(title: "Sign out", style: .destructive) { _ in try? AuthService.shared.signOut() })
        present(alert, animated: true)
    }

    private func saveSettings(_ request: SettingsPatchRequest) async {
        do {
            try await writeSettings(request)
            Feedback.success()
            showMessage("Saved")
        } catch { showError(error) }
    }

    private func writeSettings(_ request: SettingsPatchRequest) async throws {
        let _: SettingsResponse = try await store.api.send("/settings", method: "PATCH", body: request)
        try await store.refreshSettings()
    }

    private func numberText(_ value: Double?) -> String? { value.map { String(Int($0)) } }
}
