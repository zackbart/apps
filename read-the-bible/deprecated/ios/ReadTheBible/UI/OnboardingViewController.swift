import UIKit

/// The first visit, end to end: what this is, which plan, then three short
/// questions. The walkthrough is one sheet throughout, and the sheet is as tall
/// as the step standing in it: the catalog of plans fills the screen, the one
/// line asking for an address takes a third of it, and the sheet moves between
/// the two on the same curve the step arrives on.
final class OnboardingViewController: SheetViewController {
    private let bootstrap: Bootstrap
    private let completion: () -> Void
    private let primary = ActionButton("Get started")
    private let secondary = UIButton(type: .system)
    private let dots = UIStackView.horizontal(spacing: 8)
    private var dotWidths: [NSLayoutConstraint] = []
    private var step = 0
    private var selectedPlan: String
    private var selectedTranslation: String
    private var selectedFont: ReadingFont
    private var emailField: UITextField?
    private weak var chosenPlanCard: PlanPickControl?
    private weak var outgoing: UIView?
    private var hour = 5
    /// The account an already-taken address restored onto this device. Once it
    /// is here it is the truth, and the last step reports it rather than asking
    /// for anything else.
    private var restored: Bootstrap?

    private static let stepCount = 5
    private static let dotWidth: CGFloat = 7
    private static let lozengeWidth: CGFloat = 20
    /// How far a step travels on the way in or out. Enough to read as direction.
    private static let handover: CGFloat = 14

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
        buildDots()
        primary.addTarget(self, action: #selector(nextStep), for: .touchUpInside)
        secondary.setTitle("Skip — just read", for: .normal)
        secondary.setTitleColor(Theme.muted, for: .normal)
        secondary.titleLabel?.font = Theme.ui(15)
        secondary.heightAnchor.constraint(equalToConstant: 36).isActive = true
        secondary.addTarget(self, action: #selector(skip), for: .touchUpInside)
        footer.addArrangedSubview(primary)
        footer.addArrangedSubview(secondary)
        renderStep(animated: false)
    }

    // MARK: The dots

    /// A page control rather than a bar: one dot per step, the current one drawn
    /// out into a lozenge. Its width is a constraint so it can move on.
    private func buildDots() {
        for _ in 0..<Self.stepCount {
            let dot = UIView()
            dot.layer.cornerRadius = Self.dotWidth / 2
            dot.translatesAutoresizingMaskIntoConstraints = false
            let width = dot.widthAnchor.constraint(equalToConstant: Self.dotWidth)
            NSLayoutConstraint.activate([dot.heightAnchor.constraint(equalToConstant: Self.dotWidth), width])
            dotWidths.append(width)
            dots.addArrangedSubview(dot)
        }
        // One element for the row: five unlabelled dots are five stops that say
        // nothing. UIKit has no progress-bar trait, so the value carries it.
        dots.isAccessibilityElement = true
        dots.accessibilityLabel = "Progress"
        dots.accessibilityTraits = .updatesFrequently
        sheet.addSubview(dots)
        dots.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            dots.topAnchor.constraint(equalTo: sheet.topAnchor, constant: 23),
            dots.centerXAnchor.constraint(equalTo: sheet.centerXAnchor),
        ])
    }

    private func syncDots(animated: Bool) {
        let apply = {
            for (index, dot) in self.dots.arrangedSubviews.enumerated() {
                dot.backgroundColor = index == self.step ? Theme.ink : (index < self.step ? Theme.faint : Theme.rule)
                self.dotWidths[index].constant = index == self.step ? Self.lozengeWidth : Self.dotWidth
            }
            self.dots.layoutIfNeeded()
        }
        dots.accessibilityValue = "Step \(step + 1) of \(Self.stepCount)"
        guard animated, Theme.motion, isViewLoaded, view.window != nil else { apply(); return }
        Theme.sheetAnimator(0.4, apply).startAnimation()
    }

    // MARK: One step handing over to the next

    /// The step that leaves goes the way the reader came from and fades; the one
    /// that arrives comes from the other side. `direction` is 1 going on, -1
    /// going back. `rise` is for the one step that is an answer rather than a
    /// question: it comes up from under itself instead of in from the side.
    private func renderStep(direction: CGFloat = 1, animated: Bool = true, rise: Bool = false) {
        let moving = animated && Theme.motion && isViewLoaded && view.window != nil
        // The keyboard belongs to the step that asked for it. It is sent away
        // first, so the sheet's foot comes down with the step it came up for
        // rather than holding the next question against the keyboard.
        view.endEditing(true)
        if moving { lift(direction) }
        setLightDim(step == 2)
        syncDots(animated: animated)
        contentStack.arrangedSubviews.forEach { $0.removeFromSuperview() }
        chosenPlanCard = nil
        emailField = nil
        showSecondary(step != Self.stepCount - 1 || restored == nil)
        switch step {
        case 0: intro()
        case 1: plans()
        case 2: scriptureOptions()
        case 3: email()
        default: if let restored { welcomeBack(restored) } else { delivery() }
        }
        // Each step arrives at its own top, whatever the last one was left at.
        // Set before the sheet is measured, so the well is not scrolling while
        // its own frame is on the way to a new height.
        bodyScroll.contentOffset = CGPoint(x: 0, y: -bodyScroll.adjustedContentInset.top)
        // The sheet takes the height this step needs — and with it the foot the
        // secondary line was just added to or taken out of, on the one curve.
        updateSheetHeight(animated: moving)
        if step == 1 { revealChosenPlan() }
        guard moving else { return }
        contentStack.alpha = 0
        contentStack.transform = rise
            ? CGAffineTransform(translationX: 0, y: 12)
            : CGAffineTransform(translationX: Self.handover * direction, y: 0)
        let fade = UIViewPropertyAnimator(duration: 0.24, curve: .easeInOut) { self.contentStack.alpha = 1 }
        fade.startAnimation(afterDelay: 0.07)
        Theme.sheetAnimator(0.4) { self.contentStack.transform = .identity }.startAnimation(afterDelay: 0.04)
    }

    /// The outgoing step, kept on screen as a snapshot while the new one is
    /// built underneath it. It is gone inside 130ms; overlapping the two fades
    /// for longer reads as mush.
    private func lift(_ direction: CGFloat) {
        outgoing?.removeFromSuperview()
        guard let snapshot = bodyScroll.snapshotView(afterScreenUpdates: false) else { return }
        snapshot.isUserInteractionEnabled = false
        snapshot.frame = sheet.convert(bodyScroll.bounds, from: bodyScroll)
        sheet.addSubview(snapshot)
        outgoing = snapshot
        UIViewPropertyAnimator(duration: 0.13, curve: .easeInOut) { snapshot.alpha = 0 }.startAnimation()
        let slide = UIViewPropertyAnimator(duration: 0.2, controlPoint1: CGPoint(x: 0.4, y: 0), controlPoint2: CGPoint(x: 1, y: 0)) {
            snapshot.transform = CGAffineTransform(translationX: -Self.handover * direction, y: 0)
        }
        slide.addCompletion { _ in snapshot.removeFromSuperview() }
        slide.startAnimation()
    }

    /// The plan step opens on the plan being read rather than on the top of the
    /// list. A plan inside the first well-full is already on screen, and moving
    /// the list would only scroll the heading away to answer nothing. Set
    /// outright: the step is still sliding in behind this.
    private func revealChosenPlan() {
        guard let card = chosenPlanCard else { return }
        let overflow = bodyScroll.contentSize.height - bodyScroll.bounds.height
        guard overflow > 0 else { return }
        let box = contentStack.convert(card.frame, to: bodyScroll)
        guard box.maxY > bodyScroll.bounds.height - 24 else { return }
        bodyScroll.contentOffset.y = min(max(0, box.midY - bodyScroll.bounds.height / 2), overflow)
    }

    // MARK: The steps

    private func intro() {
        contentStack.spacing = 0
        titleLabel.setText("A few chapters, every morning.")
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
        primary.setConfiguredTitle("Get started")
        secondary.setConfiguredTitle("Skip — just read")
    }

    private func plans() {
        contentStack.spacing = 10
        titleLabel.setText("Choose how you’ll read")
        contentStack.addArrangedSubview(body("Today becomes day one. You can change plans whenever you like, and the one you leave waits where you left it."))
        let plans = bootstrap.planStates ?? PlanCatalogFallback.plans
        for plan in plans {
            let card = PlanPickControl(plan: plan, selected: plan.id == selectedPlan)
            if plan.id == selectedPlan { chosenPlanCard = card }
            // The tap is answered by the tile itself filling its mark. Rebuilding
            // the step would flash the whole catalog to say one thing.
            card.addAction(UIAction { [weak self, weak card] _ in
                guard let self, let card, !card.isPicked else { return }
                UISelectionFeedbackGenerator().selectionChanged()
                self.selectedPlan = plan.id
                self.chosenPlanCard = card
                for tile in self.contentStack.arrangedSubviews.compactMap({ $0 as? PlanPickControl }) {
                    tile.setPicked(tile === card, animated: true)
                }
            }, for: .touchUpInside)
            contentStack.addArrangedSubview(card)
        }
        primary.setConfiguredTitle("Continue")
        secondary.setConfiguredTitle("Back")
    }

    private func scriptureOptions() {
        contentStack.spacing = 14
        titleLabel.setText("Make it yours")
        contentStack.addArrangedSubview(body("The reading behind this changes as you tap."))
        contentStack.addArrangedSubview(caption("Translation"))
        let translations = TranslationCatalog.all.map { (value: $0.id, title: $0.shortName, face: Theme.ui(13)) }
        contentStack.addArrangedSubview(OptionGridView(options: translations, columns: 4, minimumHeight: 40, selected: selectedTranslation) { [weak self] value in
            // Held here and written with Continue, as before: the reading behind
            // the sheet is re-rendered from the payload it already has, so a
            // translation could only be previewed by saving it and making the
            // reader's page refetch — which would commit a choice a reader who
            // taps Back never made.
            self?.selectedTranslation = value
        })
        contentStack.addArrangedSubview(caption("Typeface"))
        // Each tile is set in the face it names, so the tile is the specimen and
        // needs no caption under it. The three old-style faces are set two points
        // larger, the same compensation the reading itself gets.
        let fonts = ReadingFont.allCases.map {
            (value: $0.rawValue, title: $0.title, face: UIFont(name: $0.postScriptName, size: $0.baseSize - 2) ?? Theme.ui(15))
        }
        contentStack.addArrangedSubview(OptionGridView(options: fonts, columns: 3, minimumHeight: 42, selected: selectedFont.rawValue) { [weak self] value in
            guard let font = ReadingFont(rawValue: value) else { return }
            self?.selectedFont = font
            UserDefaults.standard.set(font.rawValue, forKey: "readingFont")
            // The promise in the line above this: the reading behind the lifted
            // scrim is reset in the new face on the tap, not on Continue.
            NotificationCenter.default.post(name: .readingPreferencesChanged, object: nil)
        })
        primary.setConfiguredTitle("Continue")
        secondary.setConfiguredTitle("Back")
    }

    private func email() {
        contentStack.spacing = 18
        titleLabel.setText("Save your choices")
        contentStack.addArrangedSubview(body("Add your email to save your plan, your place, and your reading choices."))
        contentStack.addArrangedSubview(body("You can open your reading on any device with everything just as you left it. No password needed."))
        let field = UITextField()
        // Both colours, or the stock black label and grey placeholder stay black
        // and grey on sepia and on night.
        field.textColor = Theme.ink
        field.attributedPlaceholder = NSAttributedString(
            string: "you@example.com", attributes: [.foregroundColor: Theme.faint, .font: Theme.ui()]
        )
        field.keyboardType = .emailAddress
        field.textContentType = .emailAddress
        field.autocapitalizationType = .none
        field.autocorrectionType = .no
        field.font = Theme.ui()
        field.layer.borderColor = Theme.field.resolvedColor(with: traitCollection).cgColor
        field.layer.borderWidth = 1
        field.layer.cornerRadius = 10
        field.registerForTraitChanges([UITraitUserInterfaceStyle.self, SurfaceTrait.self]) { (view: UITextField, _: UITraitCollection) in
            view.layer.borderColor = Theme.field.resolvedColor(with: view.traitCollection).cgColor
        }
        field.leftView = UIView(frame: CGRect(x: 0, y: 0, width: 14, height: 1)); field.leftViewMode = .always
        field.heightAnchor.constraint(equalToConstant: 46).isActive = true
        field.text = bootstrap.profile.email
        emailField = field
        contentStack.addArrangedSubview(field)
        primary.setConfiguredTitle("Save and continue")
        secondary.setConfiguredTitle("Not now")
    }

    private func delivery() {
        contentStack.spacing = 18
        titleLabel.setText("Choose a time")
        contentStack.addArrangedSubview(body("You can receive each day’s reading by email, on your Kindle, or as a notification. Choose a time now — nothing turns on yet."))
        let row = RowButton(name: "Time", note: "Used by every enabled delivery method", value: hourLabel(hour))
        row.addAction(UIAction { [weak self, weak row] _ in
            guard let self else { return }
            let choices = (0..<24).map { (String($0), self.hourLabel($0)) }
            self.present(ChoiceSheetViewController(title: "Delivery time", choices: choices, selected: String(self.hour)) { value in
                self.hour = Int(value) ?? 5; row?.valueLabel.setText(self.hourLabel(self.hour))
            }, animated: false)
        }, for: .touchUpInside)
        let zone = RowButton(name: "Time zone", value: TimeZone.current.identifier.replacingOccurrences(of: "_", with: " "))
        let group = GroupView(); group.addRow(row); group.addRow(zone); contentStack.addArrangedSubview(group)
        contentStack.addArrangedSubview(UILabel.label("Your plan rides along. Nothing is sent until you choose a method in Preferences.", font: Theme.ui(12), color: Theme.faint, lines: 0))
        primary.setConfiguredTitle("Continue")
        secondary.setConfiguredTitle("Back")
    }

    /// The last step for a reader who turned out to have been here before. It
    /// asks nothing: their time, their methods, and their place are already
    /// set, and a second "choose a time" would be a question they answered
    /// months ago. So the step reports instead — this is what came back, and
    /// none of it was written over.
    private func welcomeBack(_ account: Bootstrap) {
        contentStack.spacing = 16
        titleLabel.setText("Welcome back")
        contentStack.addArrangedSubview(body("We found your reading. Your plan, your place, and your choices came back with it — nothing you tapped on the way here was written over them."))
        let group = GroupView()
        if let plan = account.plan { group.addRow(factRow(plan.name, value: dayLabel(plan))) }
        let chapters = account.readings.count
        group.addRow(factRow("Today", value: "\(chapters) chapter\(chapters == 1 ? "" : "s")"))
        group.addRow(factRow("Reading", value: "\(account.translation.shortName)  ·  \(account.profile.fontPreference.title)"))
        group.addRow(factRow("Delivery", value: deliveryLabel(account)))
        contentStack.addArrangedSubview(group)
        contentStack.addArrangedSubview(UILabel.label("All of it is in Preferences whenever you want to change it.", font: Theme.ui(12), color: Theme.faint, lines: 0))
        primary.setConfiguredTitle("Start reading")
    }

    /// The foot loses its second line on the last step for a restored reader —
    /// there is nothing to go back to, since the step behind it asked for an
    /// address that has already been answered. It leaves on the same curve the
    /// step arrives on rather than blinking out from under the finger that just
    /// tapped, which would drop the primary button 19 points. The layout is left
    /// to the height update at the end of the step, which is on the same curve:
    /// laying out here would measure the sheet against a well that has been
    /// emptied and not yet filled.
    private func showSecondary(_ shown: Bool) {
        guard secondary.isHidden == shown else { return }
        let apply = { self.secondary.isHidden = !shown; self.secondary.alpha = shown ? 1 : 0 }
        guard Theme.motion, isViewLoaded, view.window != nil else { apply(); return }
        if shown { secondary.alpha = 0 }
        Theme.sheetAnimator(0.3, apply).startAnimation()
    }

    /// A row that states rather than offers: no highlight, no chevron, and one
    /// accessibility element saying the pair.
    private func factRow(_ name: String, value: String) -> UIView {
        let nameLabel = UILabel.label(name, font: Theme.ui(), lines: 2)
        let valueLabel = UILabel.label(value, font: Theme.ui(14), color: Theme.muted, lines: 2)
        valueLabel.textAlignment = .right
        valueLabel.setContentCompressionResistancePriority(.required, for: .horizontal)
        valueLabel.setContentHuggingPriority(.required, for: .horizontal)
        let row = UIStackView.horizontal([nameLabel, valueLabel], spacing: 12)
        row.alignment = .center
        row.isLayoutMarginsRelativeArrangement = true
        row.layoutMargins = UIEdgeInsets(top: 12, left: 16, bottom: 12, right: 16)
        row.isAccessibilityElement = true
        row.accessibilityLabel = name
        row.accessibilityValue = value
        return row
    }

    private func dayLabel(_ plan: ActivePlan) -> String {
        guard let total = plan.totalDays else { return "Day \(plan.day)" }
        return "Day \(plan.day) of \(total)"
    }

    /// Only what this device can honestly claim: email and Kindle are the
    /// account's and travel with it. Web push belongs to a browser somewhere
    /// else, and the daily notification here is set on the device in
    /// Preferences, so neither is promised by a line about a restored profile.
    private func deliveryLabel(_ account: Bootstrap) -> String {
        guard let delivery = account.delivery else { return "Nothing scheduled" }
        var methods: [String] = []
        if delivery.email { methods.append("Email") }
        if delivery.kindle { methods.append("Kindle") }
        guard !methods.isEmpty else { return "Nothing scheduled" }
        return "\(methods.joined(separator: " and ")) at \(hourLabel(delivery.hour))"
    }

    // MARK: The way through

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
                    let identity = try await APIClient.shared.adoptIdentity(email: address, timeZone: TimeZone.current.identifier)
                    if identity.existing, let account = identity.account { adopt(account) }
                    else { step += 1; renderStep() }
                }
                catch { showError(error) }
                primary.isEnabled = true
            }
            return
        }
        if step == 4 {
            // A restored account has a time and methods already. Nothing here
            // is theirs to save.
            if restored != nil { finish("completed"); return }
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

    /// The address was already somebody's, so this device is now that reader.
    /// Everything picked on the way here stays picked only where the account
    /// agrees: the plan, the translation, and the face come off the restored
    /// profile, and nothing is written back over it. The screens behind the
    /// sheet are told to start again from scratch, because the page they are
    /// holding belongs to the reader who was here a minute ago.
    private func adopt(_ account: Bootstrap) {
        restored = account
        selectedPlan = account.plan?.id ?? selectedPlan
        selectedTranslation = account.profile.translationPreference
        selectedFont = account.profile.fontPreference
        hour = account.delivery?.hour ?? account.profile.deliveryHour
        UserDefaults.standard.set(account.profile.fontPreference.rawValue, forKey: "readingFont")
        UINotificationFeedbackGenerator().notificationOccurred(.success)
        NotificationCenter.default.post(name: .profileChanged, object: nil, userInfo: ["reset": true])
        step = Self.stepCount - 1
        renderStep(direction: 0, rise: true)
    }

    @objc private func skip() {
        if step == 0 { finish("skipped") }
        else if step == 3 { step += 1; renderStep() }
        else if step == 4, restored != nil { finish("completed") }
        else { step -= 1; renderStep(direction: -1) }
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
    private func hourLabel(_ hour: Int) -> String { "\((hour + 11) % 12 + 1):00 \(hour < 12 ? "AM" : "PM")" }
    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }
}

/// The walkthrough's two choices: tiles in a hairline card. The card gives the
/// options a margin to sit inside instead of running to the sheet's edge, and
/// the tiles are quiet fills rather than outlines, so a card of them does not
/// read as a box full of boxes.
private final class OptionGridView: UIView {
    private var chips: [ChipButton] = []
    private let onPick: (String) -> Void

    init(options: [(value: String, title: String, face: UIFont)], columns: Int, minimumHeight: CGFloat, selected: String, onPick: @escaping (String) -> Void) {
        self.onPick = onPick
        super.init(frame: .zero)
        let gap: CGFloat = 8
        layer.borderColor = Theme.rule.resolvedColor(with: traitCollection).cgColor
        layer.borderWidth = 1 / UIScreen.main.scale
        layer.cornerRadius = 16
        layer.cornerCurve = .continuous
        registerForTraitChanges([UITraitUserInterfaceStyle.self, SurfaceTrait.self]) { (view: OptionGridView, _: UITraitCollection) in
            view.layer.borderColor = Theme.rule.resolvedColor(with: view.traitCollection).cgColor
        }
        let rows = UIStackView.vertical(spacing: gap)
        for start in stride(from: 0, to: options.count, by: columns) {
            let slice = options[start..<min(start + columns, options.count)]
            let row = UIStackView.horizontal(spacing: gap)
            row.distribution = slice.count == columns ? .fillEqually : .fill
            for option in slice {
                let chip = ChipButton(value: option.value, title: option.title, face: option.face, minimumHeight: minimumHeight)
                chip.setPicked(option.value == selected, animated: false)
                chip.addAction(UIAction { [weak self, weak chip] _ in
                    guard let self, let chip else { return }
                    self.pick(chip)
                }, for: .touchUpInside)
                chips.append(chip)
                row.addArrangedSubview(chip)
            }
            // A short row keeps the grid's columns rather than being padded out
            // with dead cells: every chip but the last is one column wide, and
            // the last one closes the row.
            if slice.count < columns {
                let column = 1 / CGFloat(columns)
                for chip in row.arrangedSubviews.dropLast() {
                    chip.widthAnchor.constraint(equalTo: row.widthAnchor, multiplier: column, constant: -gap * CGFloat(columns - 1) * column).isActive = true
                }
                row.arrangedSubviews.last?.setContentHuggingPriority(.defaultLow, for: .horizontal)
            }
            rows.addArrangedSubview(row)
        }
        addSubview(rows)
        rows.pin(to: self, insets: UIEdgeInsets(top: 8, left: 8, bottom: 8, right: 8))
    }

    /// The tap is answered by the fill moving, and by nothing else moving.
    private func pick(_ chip: ChipButton) {
        guard !chip.isPicked else { return }
        UISelectionFeedbackGenerator().selectionChanged()
        for other in chips { other.setPicked(other === chip, animated: true) }
        onPick(chip.value)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }
}

private final class ChipButton: UIButton {
    let value: String
    private(set) var isPicked = false

    init(value: String, title: String, face: UIFont, minimumHeight: CGFloat) {
        self.value = value
        super.init(frame: .zero)
        var configuration = UIButton.Configuration.filled()
        // A configured button draws its own title and ignores titleLabel?.font,
        // which is what used to set every typeface chip in Lexend.
        configuration.title(title, font: face)
        configuration.titleAlignment = .center
        configuration.titleLineBreakMode = .byWordWrapping
        configuration.background.cornerRadius = 10
        configuration.background.strokeWidth = 0
        configuration.contentInsets = NSDirectionalEdgeInsets(top: 5, leading: 5, bottom: 5, trailing: 5)
        self.configuration = configuration
        heightAnchor.constraint(greaterThanOrEqualToConstant: minimumHeight).isActive = true
        isAccessibilityElement = true
        accessibilityLabel = title
        paint()
    }

    func setPicked(_ picked: Bool, animated: Bool) {
        guard picked != isPicked else { return }
        isPicked = picked
        guard animated, Theme.motion else { paint(); return }
        UIView.transition(with: self, duration: 0.15, options: [.transitionCrossDissolve, .allowUserInteraction]) {
            self.paint()
            self.layoutIfNeeded()
        }
    }

    private func paint() {
        guard var configuration else { return }
        configuration.baseBackgroundColor = isPicked ? Theme.ink : Theme.hair
        configuration.baseForegroundColor = isPicked ? Theme.paper : Theme.muted
        self.configuration = configuration
        accessibilityTraits = isPicked ? [.button, .selected] : .button
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }
}

/// A plan, chosen in place: the whole tile is the target, the chosen one fills
/// its mark, and the foot commits it.
private final class PlanPickControl: UIControl {
    private let ring = UIView()
    private let tick = UILabel.label("✓", font: Theme.ui(11, weight: .semibold), color: Theme.paper)
    private(set) var isPicked: Bool
    private let name: String

    init(plan: CatalogPlan, selected: Bool) {
        isPicked = selected
        name = plan.name
        super.init(frame: .zero)
        layer.cornerRadius = 12
        layer.cornerCurve = .continuous
        // An empty ring that fills with a tick, rather than a tick that appears.
        ring.layer.borderWidth = 1.5
        ring.layer.cornerRadius = 10
        ring.clipsToBounds = true
        ring.translatesAutoresizingMaskIntoConstraints = false
        tick.textAlignment = .center
        ring.addSubview(tick)
        tick.pin(to: ring)
        NSLayoutConstraint.activate([ring.widthAnchor.constraint(equalToConstant: 20), ring.heightAnchor.constraint(equalToConstant: 20)])
        let nameLabel = UILabel.label(plan.name, font: Theme.ui(16, weight: .semibold), lines: 2)
        let top = UIStackView.horizontal([nameLabel, UIView(), ring], spacing: 12); top.alignment = .top
        let blurb = UILabel.label(plan.blurb, font: Theme.ui(13), color: Theme.muted, lines: 2)
        let facts = UILabel.label("\(plan.duration)   ·   \(plan.shape)", font: Theme.ui(11), color: Theme.faint, lines: 2)
        let stack = UIStackView.vertical([top, blurb, facts], spacing: 6)
        stack.isUserInteractionEnabled = false
        addSubview(stack)
        stack.pin(to: self, insets: UIEdgeInsets(top: 14, left: 16, bottom: 14, right: 16))
        registerForTraitChanges([UITraitUserInterfaceStyle.self, SurfaceTrait.self]) { (control: PlanPickControl, _: UITraitCollection) in
            control.paint(animated: false)
        }
        paint(animated: false)
        isAccessibilityElement = true
        syncAccessibility()
    }

    func setPicked(_ picked: Bool, animated: Bool) {
        guard picked != isPicked else { return }
        isPicked = picked
        paint(animated: animated)
        syncAccessibility()
    }

    private func paint(animated: Bool) {
        let apply = {
            self.layer.borderColor = (self.isPicked ? Theme.ink : Theme.rule).resolvedColor(with: self.traitCollection).cgColor
            self.layer.borderWidth = self.isPicked ? 2 : 1 / UIScreen.main.scale
            self.ring.layer.borderColor = (self.isPicked ? Theme.ink : Theme.field).resolvedColor(with: self.traitCollection).cgColor
            self.ring.backgroundColor = self.isPicked ? Theme.ink : .clear
            self.tick.alpha = self.isPicked ? 1 : 0
            self.tick.transform = self.isPicked ? .identity : CGAffineTransform(scaleX: 0.6, y: 0.6)
        }
        guard animated, Theme.motion else { apply(); return }
        Theme.sheetAnimator(0.16, apply).startAnimation()
    }

    private func syncAccessibility() {
        accessibilityLabel = name
        accessibilityValue = isPicked ? "Selected" : nil
        accessibilityTraits = isPicked ? [.button, .selected] : .button
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }
}
