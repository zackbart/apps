import UIKit

final class OnboardingViewController: SheetViewController {
    private let bootstrap: Bootstrap
    private let completion: () -> Void
    private let primary = ActionButton("Get started")
    private let secondary = UIButton(type: .system)
    private let dots = UIStackView.horizontal(spacing: 8)
    private var step = 0
    private var selectedPlan: String
    private var selectedTranslation: String
    private var selectedFont: ReadingFont
    private var emailField: UITextField?
    private var hour = 5

    init(bootstrap: Bootstrap, completion: @escaping () -> Void) {
        self.bootstrap = bootstrap
        self.completion = completion
        selectedPlan = bootstrap.plan?.id ?? "horner"
        selectedTranslation = bootstrap.profile.translationPreference
        selectedFont = bootstrap.profile.fontPreference
        super.init(title: "A few chapters, every morning.", heightRatio: 0.88)
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        for index in 0..<5 {
            let dot = UIView(); dot.layer.cornerRadius = 3.5; dot.tag = index
            dot.translatesAutoresizingMaskIntoConstraints = false
            NSLayoutConstraint.activate([dot.heightAnchor.constraint(equalToConstant: 7), dot.widthAnchor.constraint(equalToConstant: index == 0 ? 20 : 7)])
            dots.addArrangedSubview(dot)
        }
        sheet.addSubview(dots)
        dots.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([dots.topAnchor.constraint(equalTo: sheet.topAnchor, constant: 23), dots.centerXAnchor.constraint(equalTo: sheet.centerXAnchor)])
        primary.addTarget(self, action: #selector(nextStep), for: .touchUpInside)
        secondary.setTitle("Skip — just read", for: .normal)
        secondary.setTitleColor(Theme.muted, for: .normal)
        secondary.titleLabel?.font = Theme.ui(15)
        secondary.heightAnchor.constraint(equalToConstant: 36).isActive = true
        secondary.addTarget(self, action: #selector(skip), for: .touchUpInside)
        footer.addArrangedSubview(primary)
        footer.addArrangedSubview(secondary)
        renderStep()
    }

    private func renderStep() {
        setLightDim(step == 2)
        contentStack.arrangedSubviews.forEach { $0.removeFromSuperview() }
        for (index, dot) in dots.arrangedSubviews.enumerated() {
            dot.backgroundColor = index == step ? Theme.ink : Theme.field
        }
        switch step {
        case 0: intro()
        case 1: plans()
        case 2: scriptureOptions()
        case 3: email()
        case 4: delivery()
        default: delivery()
        }
    }

    private func intro() {
        contentStack.spacing = 0
        titleLabel.text = "A few chapters, every morning."
        let introduction = body("Pick a plan. From then on it tells you what to read — open it tomorrow and today’s chapters are waiting.")
        contentStack.addArrangedSubview(introduction)
        contentStack.setCustomSpacing(12, after: introduction)
        let points = [
            ("It keeps your place", "The plan moves forward a day at a time, the same on every device."),
            ("Read it or listen", "Nine translations, five typefaces, and audio for several of them."),
            ("It comes to you", "A daily reminder, email, or Kindle — and it still works with no signal."),
        ]
        for (title, copy) in points {
            contentStack.addArrangedSubview(HairlineView())
            let stack = UIStackView.vertical([UILabel.label(title, font: Theme.ui(16, weight: .semibold)), body(copy)], spacing: 3)
            stack.isLayoutMarginsRelativeArrangement = true
            stack.layoutMargins = UIEdgeInsets(top: 10, left: 0, bottom: 10, right: 0)
            contentStack.addArrangedSubview(stack)
        }
        primary.configuration?.title = "Get started"
        secondary.setTitle("Skip — just read", for: .normal)
    }

    private func plans() {
        contentStack.spacing = 10
        titleLabel.text = "Choose how you’ll read"
        contentStack.addArrangedSubview(body("Today becomes day one. You can change plans whenever you like, and the one you leave waits where you left it."))
        let plans = bootstrap.planStates ?? PlanCatalogFallback.plans
        for plan in plans {
            let selected = plan.id == selectedPlan
            let card = PlanPickControl(plan: plan, selected: selected)
            card.addAction(UIAction { [weak self] _ in self?.selectedPlan = plan.id; self?.renderStep() }, for: .touchUpInside)
            contentStack.addArrangedSubview(card)
        }
        primary.configuration?.title = "Continue"
        secondary.setTitle("Back", for: .normal)
    }

    private func scriptureOptions() {
        contentStack.spacing = 14
        titleLabel.text = "Make it yours"
        contentStack.addArrangedSubview(body("The reading behind this changes as you tap."))
        contentStack.addArrangedSubview(caption("Translation"))
        let translations = TranslationCatalog.all.map { ($0.id, $0.shortName, Theme.ui(13)) }
        contentStack.addArrangedSubview(optionGrid(translations, columns: 4, selected: selectedTranslation) { [weak self] value in
            self?.selectedTranslation = value
            self?.renderStep()
        })
        contentStack.addArrangedSubview(caption("Typeface"))
        let fonts = ReadingFont.allCases.map { ($0.rawValue, $0.title, UIFont(name: $0.postScriptName, size: 15) ?? Theme.ui(15)) }
        contentStack.addArrangedSubview(optionGrid(fonts, columns: 3, selected: selectedFont.rawValue) { [weak self] value in
            guard let font = ReadingFont(rawValue: value) else { return }
            self?.selectedFont = font
            UserDefaults.standard.set(font.rawValue, forKey: "readingFont")
            self?.renderStep()
        })
        primary.configuration?.title = "Continue"
        secondary.setTitle("Back", for: .normal)
    }

    private func email() {
        contentStack.spacing = 18
        titleLabel.text = "Save your choices"
        contentStack.addArrangedSubview(body("Add your email to save your plan, your place, and your reading choices."))
        contentStack.addArrangedSubview(body("You can open your reading on any device with everything just as you left it. No password needed."))
        let field = UITextField()
        field.placeholder = "you@example.com"
        field.keyboardType = .emailAddress
        field.textContentType = .emailAddress
        field.autocapitalizationType = .none
        field.autocorrectionType = .no
        field.font = Theme.ui()
        field.layer.borderColor = Theme.field.cgColor
        field.layer.borderWidth = 1
        field.layer.cornerRadius = 10
        field.leftView = UIView(frame: CGRect(x: 0, y: 0, width: 14, height: 1)); field.leftViewMode = .always
        field.heightAnchor.constraint(equalToConstant: 46).isActive = true
        field.text = bootstrap.profile.email
        emailField = field
        contentStack.addArrangedSubview(field)
        primary.configuration?.title = "Save and continue"
        secondary.setTitle("Not now", for: .normal)
    }

    private func delivery() {
        contentStack.spacing = 18
        titleLabel.text = "Choose a time"
        contentStack.addArrangedSubview(body("You can receive each day’s reading by email, on your Kindle, or as a notification. Choose a time now — nothing turns on yet."))
        let row = RowButton(name: "Time", note: "Used by every enabled delivery method", value: hourLabel(hour))
        row.addAction(UIAction { [weak self, weak row] _ in
            guard let self else { return }
            let choices = (0..<24).map { (String($0), self.hourLabel($0)) }
            self.present(ChoiceSheetViewController(title: "Delivery time", choices: choices, selected: String(self.hour)) { value in
                self.hour = Int(value) ?? 5; row?.valueLabel.text = self.hourLabel(self.hour)
            }, animated: false)
        }, for: .touchUpInside)
        let zone = RowButton(name: "Time zone", value: TimeZone.current.identifier.replacingOccurrences(of: "_", with: " "))
        let group = GroupView(); group.addRow(row); group.addRow(zone); contentStack.addArrangedSubview(group)
        contentStack.addArrangedSubview(UILabel.label("Your plan rides along. Nothing is sent until you choose a method in Preferences.", font: Theme.ui(12), color: Theme.faint, lines: 0))
        primary.configuration?.title = "Continue"
        secondary.setTitle("Back", for: .normal)
    }

    @objc private func nextStep() {
        if step == 1, selectedPlan != bootstrap.plan?.id {
            primary.isEnabled = false
            Task { @MainActor in
                do { try await APIClient.shared.switchPlan(to: selectedPlan, current: bootstrap.plan?.id, revision: bootstrap.planRevision); step += 1; renderStep() }
                catch { showError(error) }
                primary.isEnabled = true
            }
            return
        }
        if step == 2 {
            primary.isEnabled = false
            Task { @MainActor in
                do {
                    try await APIClient.shared.savePreference(font: selectedFont, translation: selectedTranslation)
                    step += 1
                    renderStep()
                } catch { showError(error) }
                primary.isEnabled = true
            }
            return
        }
        if step == 3, let address = emailField?.text?.trimmingCharacters(in: .whitespacesAndNewlines), !address.isEmpty {
            primary.isEnabled = false
            Task { @MainActor in
                do {
                    let identity = try await APIClient.shared.saveIdentity(email: address, timeZone: TimeZone.current.identifier)
                    if identity.existing == true {
                        let restored = try await APIClient.shared.bootstrap()
                        if restored.plan?.id != selectedPlan {
                            try await APIClient.shared.switchPlan(to: selectedPlan, current: restored.plan?.id, revision: restored.planRevision)
                        }
                        try await APIClient.shared.savePreference(font: selectedFont, translation: selectedTranslation)
                    }
                    step += 1
                    renderStep()
                }
                catch { showError(error) }
                primary.isEnabled = true
            }
            return
        }
        if step == 4 {
            primary.isEnabled = false
            Task { @MainActor in
                do {
                    try await APIClient.shared.saveSchedule(hour: hour, timeZone: TimeZone.current.identifier)
                    finish("completed")
                } catch { showError(error); primary.isEnabled = true }
            }
            return
        }
        step += 1
        renderStep()
    }

    @objc private func skip() {
        if step == 0 { finish("skipped") }
        else if step == 3 { step += 1; renderStep() }
        else { step -= 1; renderStep() }
    }

    private func finish(_ answer: String) {
        UserDefaults.standard.set(true, forKey: "onboardingAnswered")
        Task { try? await APIClient.shared.saveOnboarding(answer) }
        completion()
        close()
    }

    private func body(_ text: String) -> UILabel { UILabel.label(text, font: Theme.ui(15), color: Theme.muted, lines: 0) }
    private func caption(_ text: String) -> UILabel {
        let label = UILabel.label(text.uppercased(), font: Theme.ui(11), color: Theme.faint); label.letterSpacing(0.12); return label
    }
    private func optionGrid(_ options: [(String, String, UIFont)], columns: Int, selected: String, action: @escaping (String) -> Void) -> UIView {
        let card = UIView()
        card.layer.borderColor = Theme.rule.cgColor
        card.layer.borderWidth = 1 / UIScreen.main.scale
        card.layer.cornerRadius = 16
        let rows = UIStackView.vertical(spacing: 8)
        for start in stride(from: 0, to: options.count, by: columns) {
            let row = UIStackView.horizontal(spacing: 8)
            row.distribution = .fillEqually
            for option in options[start..<min(start + columns, options.count)] {
                let button = UIButton(type: .system)
                button.configuration = .filled()
                button.configuration?.title = option.1
                button.configuration?.baseBackgroundColor = option.0 == selected ? Theme.ink : Theme.hair
                button.configuration?.baseForegroundColor = option.0 == selected ? Theme.paper : Theme.muted
                button.configuration?.background.cornerRadius = 10
                button.titleLabel?.font = option.2
                button.heightAnchor.constraint(greaterThanOrEqualToConstant: 42).isActive = true
                button.addAction(UIAction { _ in action(option.0) }, for: .touchUpInside)
                row.addArrangedSubview(button)
            }
            while row.arrangedSubviews.count < columns {
                let spacer = UIView(); spacer.alpha = 0; spacer.isUserInteractionEnabled = false; row.addArrangedSubview(spacer)
            }
            rows.addArrangedSubview(row)
        }
        card.addSubview(rows)
        rows.pin(to: card, insets: UIEdgeInsets(top: 8, left: 8, bottom: 8, right: 8))
        return card
    }
    private func hourLabel(_ hour: Int) -> String { "\((hour + 11) % 12 + 1):00 \(hour < 12 ? "AM" : "PM")" }
    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }
}

private final class PlanPickControl: UIControl {
    init(plan: CatalogPlan, selected: Bool) {
        super.init(frame: .zero)
        layer.borderColor = (selected ? Theme.ink : Theme.rule).cgColor
        layer.borderWidth = selected ? 2 : 1 / UIScreen.main.scale
        layer.cornerRadius = 12
        let mark = UILabel.label(selected ? "✓" : "", font: Theme.ui(11, weight: .semibold), color: selected ? Theme.paper : Theme.faint)
        mark.textAlignment = .center
        mark.backgroundColor = selected ? Theme.ink : .clear
        mark.layer.borderColor = (selected ? Theme.ink : Theme.field).cgColor
        mark.layer.borderWidth = 1.5
        mark.layer.cornerRadius = 10
        mark.clipsToBounds = true
        mark.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([mark.widthAnchor.constraint(equalToConstant: 20), mark.heightAnchor.constraint(equalToConstant: 20)])
        let name = UILabel.label(plan.name, font: Theme.ui(16, weight: .semibold), lines: 2)
        let top = UIStackView.horizontal([name, UIView(), mark], spacing: 12); top.alignment = .top
        let blurb = UILabel.label(plan.blurb, font: Theme.ui(13), color: Theme.muted, lines: 2)
        let facts = UILabel.label("\(plan.duration)   ·   \(plan.shape)", font: Theme.ui(11), color: Theme.faint, lines: 2)
        let stack = UIStackView.vertical([top, blurb, facts], spacing: 6)
        addSubview(stack)
        stack.pin(to: self, insets: UIEdgeInsets(top: 14, left: 16, bottom: 14, right: 16))
        isAccessibilityElement = true
        accessibilityLabel = plan.name
        accessibilityValue = selected ? "Selected" : nil
        accessibilityTraits = selected ? [.button, .selected] : .button
    }
    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }
}
