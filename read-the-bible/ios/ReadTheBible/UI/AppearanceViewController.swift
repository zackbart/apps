import UIKit

/// Aa — everything that answers "is this screen comfortable right now."
///
/// Every control is inline and one tap from whatever it was: nothing here
/// drills into a second sheet, because the scrim stays lifted and the reading
/// behind it is the sample. A control that covered the page would be changing
/// something nobody can see. The block rhythm is half the usual one — this is
/// the densest panel in the app, and it is meant to sit on one screen.
final class AppearanceViewController: SheetViewController {
    private let profile: BootstrapProfile?
    private let onChange: (String?) -> Void
    private var selectedTranslation: String?
    private var selectedFont: ReadingFont
    private let versionRow = RowButton(name: "Version", note: "Used for reading and delivery")
    private var fontChips: [(font: ReadingFont, chip: UIButton)] = []
    private weak var sizeStepper: StepperView?
    private var pendingChange = false
    private let selection = UISelectionFeedbackGenerator()

    init(profile: BootstrapProfile?, onChange: @escaping (String?) -> Void) {
        self.profile = profile
        self.onChange = onChange
        selectedTranslation = profile?.translationPreference
        selectedFont = ReadingFont(rawValue: UserDefaults.standard.string(forKey: "readingFont") ?? "crimson-pro") ?? .crimsonPro
        super.init(title: "Reading appearance")
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        setLightDim(true)
        contentStack.spacing = 12
        addTranslation()
        addSurface()
        addTypeface()
        addTextControls()
        let done = ActionButton("Done")
        done.addTarget(self, action: #selector(close), for: .touchUpInside)
        footer.addArrangedSubview(done)
    }

    private func sectionLabel(_ text: String) -> UILabel {
        let label = UILabel.label(text.uppercased(), font: Theme.ui(11), color: Theme.faint)
        label.letterSpacing(0.12)
        return label
    }

    /// A caption over its control, close enough that the two read as one block.
    private func block(_ caption: String, _ control: UIView) -> UIStackView {
        UIStackView.vertical([sectionLabel(caption), control], spacing: 6)
    }

    // MARK: Bible version

    private func addTranslation() {
        let group = GroupView()
        group.addRow(versionRow)
        versionRow.setAccessory("chevron.down", tint: Theme.muted)
        // The same chooser Preferences opens, raised over this sheet. A menu
        // was a second way of asking one question; one list of nine names, in
        // one shape, is the answer everywhere.
        versionRow.accessibilityLabel = "Bible version"
        versionRow.accessibilityHint = "Used for reading and delivery"
        versionRow.addAction(UIAction { [weak self] _ in self?.pickVersion() }, for: .touchUpInside)
        syncVersion()
        contentStack.addArrangedSubview(block("Bible version", group))
    }

    private func pickVersion() {
        present(ChoiceSheetViewController(
            title: "Bible version",
            choices: TranslationCatalog.all.map { ($0.id, "\($0.shortName) — \($0.name)") },
            selected: selectedTranslation
        ) { [weak self] choice in
            guard let translation = TranslationCatalog.all.first(where: { $0.id == choice }) else { return }
            self?.choose(translation: translation)
        }, animated: false)
    }

    private func syncVersion() {
        let current = TranslationCatalog.all.first { $0.id == selectedTranslation }
        versionRow.valueLabel.setText(current?.shortName ?? selectedTranslation?.uppercased())
        versionRow.accessibilityValue = current.map { "\($0.shortName), \($0.name)" }
    }

    /// The chooser has already ticked under the finger, so this only records
    /// the answer.
    private func choose(translation: Translation) {
        guard translation.id != selectedTranslation else { return }
        selectedTranslation = translation.id
        syncVersion()
        onChange(translation.id)
        Task { try? await APIClient.shared.savePreference(translation: translation.id) }
    }

    // MARK: Surface

    private func addSurface() {
        let control = SegmentedPicker(items: ["System", "Paper", "Sepia", "Night"])
        control.selectedSegmentIndex = Surface.allCases.firstIndex(of: Theme.surface) ?? 0
        control.addAction(UIAction { sender in
            guard let control = sender.sender as? SegmentedPicker else { return }
            Theme.surface = Surface.allCases[control.selectedSegmentIndex]
        }, for: .valueChanged)
        contentStack.addArrangedSubview(block("Surface", control))
    }

    // MARK: Typeface

    private func addTypeface() {
        let card = UIView()
        card.layer.cornerRadius = 16
        card.layer.cornerCurve = .continuous
        card.layer.borderWidth = 1 / UIScreen.main.scale
        card.layer.borderColor = Theme.rule.cgColor
        card.registerForTraitChanges([UITraitUserInterfaceStyle.self, SurfaceTrait.self]) { (card: UIView, _: UITraitCollection) in
            card.layer.borderColor = Theme.rule.resolvedColor(with: card.traitCollection).cgColor
        }
        fontChips = ReadingFont.allCases.map { ($0, chip(for: $0)) }
        let chips = fontChips.map(\.chip)
        let top = UIStackView.horizontal(Array(chips.prefix(3)), spacing: 8)
        top.distribution = .fillEqually
        // Five faces over three columns: the odd one out widens to close the
        // row rather than leaving a dead cell beside it.
        let bottom = UIStackView.horizontal(Array(chips.dropFirst(3)), spacing: 8)
        if let narrow = bottom.arrangedSubviews.first, let wide = bottom.arrangedSubviews.last, narrow !== wide {
            wide.widthAnchor.constraint(equalTo: narrow.widthAnchor, multiplier: 2, constant: 8).isActive = true
        } else {
            bottom.distribution = .fillEqually
        }
        let rows = UIStackView.vertical([top, bottom], spacing: 8)
        card.addSubview(rows)
        rows.pin(to: card, insets: UIEdgeInsets(top: 6, left: 6, bottom: 6, right: 6))
        contentStack.addArrangedSubview(block("Typeface", card))
    }

    /// Each chip is its own specimen. The two families set smaller in the
    /// reading are set smaller here too, so the five read as one row.
    private func chip(for font: ReadingFont) -> UIButton {
        let button = UIButton(type: .system)
        var configuration = UIButton.Configuration.filled()
        configuration.title(font.title, font: chipFont(for: font))
        configuration.titleLineBreakMode = .byTruncatingTail
        configuration.background.cornerRadius = 10
        configuration.contentInsets = NSDirectionalEdgeInsets(top: 4, leading: 4, bottom: 4, trailing: 4)
        button.configuration = configuration
        button.titleLabel?.adjustsFontSizeToFitWidth = true
        button.titleLabel?.minimumScaleFactor = 0.78
        button.isSelected = font == selectedFont
        button.configurationUpdateHandler = { button in
            guard var configuration = button.configuration else { return }
            let on = button.isSelected
            configuration.baseBackgroundColor = on ? Theme.ink : Theme.hair
            configuration.baseForegroundColor = on ? Theme.paper : Theme.muted
            button.configuration = configuration
        }
        button.heightAnchor.constraint(greaterThanOrEqualToConstant: 42).isActive = true
        button.addAction(UIAction { [weak self] _ in self?.choose(font: font) }, for: .touchUpInside)
        return button
    }

    /// A specimen is only a specimen if it is set the way the reading is: the
    /// chips carry the reader's weight, so the weight control has something
    /// visible to move inside this sheet as well as behind it.
    private func chipFont(for font: ReadingFont) -> UIFont {
        font.font(size: font.baseSize >= 19 ? 17 : 15, weight: Theme.readingWeight)
    }

    /// Re-sets the five specimens after the weight moves. Configuration is the
    /// only place the title's font lives, so it is rewritten rather than nudged.
    private func refreshChips() {
        for (font, chip) in fontChips {
            guard var configuration = chip.configuration else { continue }
            configuration.title(font.title, font: chipFont(for: font))
            chip.configuration = configuration
        }
    }

    private func choose(font: ReadingFont) {
        selection.selectionChanged()
        guard font != selectedFont else { return }
        selectedFont = font
        UserDefaults.standard.set(font.rawValue, forKey: "readingFont")
        for (chipFont, chip) in fontChips where chip.isSelected != (chipFont == font) {
            let on = chipFont == font
            guard Theme.motion else { chip.isSelected = on; continue }
            UIView.transition(with: chip, duration: 0.15, options: [.transitionCrossDissolve, .allowUserInteraction]) {
                chip.isSelected = on
                chip.layoutIfNeeded()
            }
        }
        // The size readout names px in the chosen family's own base size.
        sizeStepper?.reformat()
        onChange(nil)
        Task { try? await APIClient.shared.savePreference(font: font) }
    }

    // MARK: Size, weight, spacing

    private func addTextControls() {
        let size = StepperView(
            value: number(forKey: "readingSize", fallback: 0), minimum: -2, maximum: 6, step: 1,
            labels: ("Smaller text", "Larger text"),
            // The stored value is an offset, but a reader is choosing a size,
            // so the readout names the px the family is actually set at — the
            // design size, not the Dynamic Type one it is drawn at.
            format: { [weak self] offset in "\(Int(self?.selectedFont.baseSize ?? 19) + offset)px" }
        ) { [weak self] value in
            UserDefaults.standard.set(value, forKey: "readingSize")
            self?.scheduleChange()
        }
        sizeStepper = size
        let weight = StepperView(
            value: number(forKey: "readingWeight", fallback: 400), minimum: 300, maximum: 600, step: 50,
            labels: ("Lighter text", "Heavier text"), format: { "\($0)" }
        ) { [weak self] value in
            UserDefaults.standard.set(value, forKey: "readingWeight")
            self?.refreshChips()
            self?.scheduleChange()
        }
        // Two short controls that were each given a whole row: side by side,
        // the sheet stays one screen.
        let duo = UIStackView.horizontal([block("Text size", size), block("Weight", weight)], spacing: 16)
        duo.distribution = .fillEqually
        contentStack.addArrangedSubview(duo)

        let leading = SegmentedPicker(items: ["Snug", "Normal", "Loose"])
        let current = UserDefaults.standard.object(forKey: "readingLeading") as? Int ?? 31
        leading.selectedSegmentIndex = [24, 28, 32].firstIndex(of: current) ?? 2
        leading.addAction(UIAction { [weak self] action in
            let control = action.sender as! SegmentedPicker
            UserDefaults.standard.set([24, 28, 32][control.selectedSegmentIndex], forKey: "readingLeading")
            self?.onChange(nil)
        }, for: .valueChanged)
        contentStack.addArrangedSubview(block("Line spacing", leading))
    }

    private func number(forKey key: String, fallback: Int) -> Int {
        UserDefaults.standard.object(forKey: key) as? Int ?? fallback
    }

    /// A held stepper repeats six times a second and each tick re-renders the
    /// chapter behind the sheet. One re-render per runloop turn is enough: the
    /// stored value is read when the render runs, so dropped ticks cost nothing.
    private func scheduleChange() {
        guard !pendingChange else { return }
        pendingChange = true
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            pendingChange = false
            onChange(nil)
        }
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }
}

/// The web's stepper: a hairline track, a value in the reader's own units, and
/// −/+ that go faint at the ends of the range. Holding one repeats.
///
/// The ends stay tappable rather than `isEnabled = false`: a disabled control
/// takes no touch, and a tap that lands on nothing is the thing this replaces.
/// It answers with a wall — a firmer tap, no movement — and tells VoiceOver it
/// is not enabled.
private final class StepperView: UIView {
    private let minimum: Int
    private let maximum: Int
    private let step: Int
    private let format: (Int) -> String
    private let onChange: (Int) -> Void
    private let minus = UIButton(type: .system)
    private let plus = UIButton(type: .system)
    private let valueLabel = UILabel.label(font: Theme.ui(13, tabular: true), color: Theme.muted, lines: 1)
    private let tick = UIImpactFeedbackGenerator(style: .light)
    private let wall = UIImpactFeedbackGenerator(style: .rigid)
    private var repeatTimer: Timer?
    private var value: Int

    init(value: Int, minimum: Int, maximum: Int, step: Int, labels: (String, String),
         format: @escaping (Int) -> String, onChange: @escaping (Int) -> Void) {
        self.value = min(maximum, max(minimum, value))
        self.minimum = minimum
        self.maximum = maximum
        self.step = step
        self.format = format
        self.onChange = onChange
        super.init(frame: .zero)
        layer.cornerRadius = 13
        layer.cornerCurve = .continuous
        layer.borderWidth = 1 / UIScreen.main.scale
        layer.borderColor = Theme.rule.cgColor
        registerForTraitChanges([UITraitUserInterfaceStyle.self, SurfaceTrait.self]) { (view: StepperView, _: UITraitCollection) in
            view.layer.borderColor = Theme.rule.resolvedColor(with: view.traitCollection).cgColor
        }
        configure(minus, glyph: "−", label: labels.0)
        configure(plus, glyph: "+", label: labels.1)
        valueLabel.textAlignment = .center
        valueLabel.adjustsFontSizeToFitWidth = true
        valueLabel.minimumScaleFactor = 0.8
        valueLabel.setContentHuggingPriority(.defaultLow, for: .horizontal)
        valueLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        let track = UIStackView.horizontal([minus, valueLabel, plus], spacing: 4)
        addSubview(track)
        track.pin(to: self, insets: UIEdgeInsets(top: 4, left: 4, bottom: 4, right: 4))
        heightAnchor.constraint(equalToConstant: 44).isActive = true
        sync()
    }

    /// Re-reads the value in whatever units it is named in now.
    func reformat() { sync() }

    private func configure(_ button: UIButton, glyph: String, label: String) {
        var configuration = UIButton.Configuration.plain()
        configuration.title(glyph, font: Theme.ui(16))
        configuration.contentInsets = .zero
        configuration.background.cornerRadius = 10
        button.configuration = configuration
        button.accessibilityLabel = label
        button.setContentHuggingPriority(.required, for: .horizontal)
        button.setContentCompressionResistancePriority(.required, for: .horizontal)
        button.widthAnchor.constraint(equalToConstant: 42).isActive = true
        button.configurationUpdateHandler = { [weak self] button in
            guard let self, var configuration = button.configuration else { return }
            let blocked = atBound(button)
            configuration.baseForegroundColor = blocked ? Theme.faint : Theme.ink
            configuration.background.backgroundColor = button.isHighlighted && !blocked ? Theme.hair : .clear
            button.configuration = configuration
        }
        button.addTarget(self, action: #selector(pressDown(_:)), for: .touchDown)
        button.addTarget(self, action: #selector(pressUp), for: [.touchUpInside, .touchUpOutside, .touchCancel, .touchDragExit])
    }

    private func atBound(_ button: UIButton) -> Bool {
        button === plus ? value >= maximum : value <= minimum
    }

    @objc private func pressDown(_ button: UIButton) {
        tick.prepare()
        stopRepeating()
        guard apply(button) else { return }
        repeatTimer = schedule(0.5, repeats: false) { [weak self, weak button] _ in
            guard let self, let button else { return }
            repeatTimer = schedule(1.0 / 6, repeats: true) { [weak self, weak button] timer in
                guard let self, let button, apply(button) else { timer.invalidate(); return }
            }
        }
    }

    @objc private func pressUp() { stopRepeating() }

    private func stopRepeating() {
        repeatTimer?.invalidate()
        repeatTimer = nil
    }

    /// Common modes, so a hold survives anything else the run loop is tracking.
    private func schedule(_ interval: TimeInterval, repeats: Bool, _ fire: @escaping (Timer) -> Void) -> Timer {
        let timer = Timer(timeInterval: interval, repeats: repeats, block: fire)
        RunLoop.main.add(timer, forMode: .common)
        return timer
    }

    @discardableResult
    private func apply(_ button: UIButton) -> Bool {
        let next = min(maximum, max(minimum, value + (button === plus ? step : -step)))
        guard next != value else { wall.impactOccurred(); return false }
        value = next
        tick.impactOccurred()
        sync()
        onChange(next)
        return true
    }

    private func sync() {
        valueLabel.text = format(value)
        for button in [minus, plus] {
            button.setNeedsUpdateConfiguration()
            button.accessibilityTraits = atBound(button) ? [.button, .notEnabled] : .button
        }
    }

    deinit { repeatTimer?.invalidate() }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }
}
