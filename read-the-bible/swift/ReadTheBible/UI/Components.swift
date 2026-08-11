import UIKit

// UIButton.Configuration draws its own title and ignores titleLabel?.font, so
// every configured button in the app has to be told the face explicitly.
extension UIButton.Configuration {
    /// Sets the title in `font`. Use where the string is set once.
    mutating func title(_ string: String, font: UIFont) {
        var attributes = AttributeContainer()
        attributes.font = font
        attributedTitle = AttributedString(string, attributes: attributes)
    }

    /// Keeps every later `configuration?.title = "…"` in `font`.
    mutating func titleFont(_ font: UIFont) {
        titleTextAttributesTransformer = UIConfigurationTextAttributesTransformer { attributes in
            var attributes = attributes
            attributes.font = font
            return attributes
        }
    }
}

extension UIButton {
    /// Replaces the title of a configured button without losing its face. A
    /// button that changes what it says under the reader's hand — "Save", then
    /// "Saving…", then "Saved" — dissolves the way a label does, and says
    /// nothing at all when the words have not moved.
    func setConfiguredTitle(_ string: String, font: UIFont? = nil, animated: Bool = true) {
        let apply = {
            guard var configuration = self.configuration else { self.setTitle(string, for: .normal); return }
            if let font { configuration.title(string, font: font) } else { configuration.title = string }
            self.configuration = configuration
        }
        guard currentConfiguredTitle != string else { return }
        guard animated, Theme.motion, window != nil else { apply(); return }
        UIView.transition(with: self, duration: 0.2, options: [.transitionCrossDissolve, .allowUserInteraction]) {
            apply()
            self.layoutIfNeeded()
        }
    }

    /// What the button says now, whichever of the three places it was set in.
    private var currentConfiguredTitle: String? {
        if let title = configuration?.title { return title }
        if let attributed = configuration?.attributedTitle { return String(attributed.characters) }
        return title(for: .normal)
    }
}

final class ActionButton: UIButton {
    init(_ title: String, hollow: Bool = false) {
        super.init(frame: .zero)
        var configuration = UIButton.Configuration.plain()
        configuration.titleFont(Theme.ui(15, weight: .medium))
        configuration.title = title
        configuration.titleLineBreakMode = .byWordWrapping
        configuration.background.cornerRadius = 22
        configuration.background.strokeWidth = hollow ? 1 : 0
        configuration.contentInsets = NSDirectionalEdgeInsets(top: 8, leading: 18, bottom: 8, trailing: 18)
        self.configuration = configuration
        configurationUpdateHandler = { [weak self] button in
            guard var configuration = button.configuration else { return }
            let on = button.isEnabled
            configuration.baseForegroundColor = on ? (hollow ? Theme.ink : Theme.paper) : Theme.faint
            configuration.background.backgroundColor = hollow ? .clear : (on ? Theme.ink : Theme.field)
            configuration.background.strokeColor = hollow ? (on ? Theme.field : Theme.rule) : .clear
            button.configuration = configuration
            self?.press(button.isHighlighted)
        }
        setNeedsUpdateConfiguration()
        heightAnchor.constraint(greaterThanOrEqualToConstant: 44).isActive = true
    }

    /// An action going live, or going away, is a change of what the button is
    /// rather than a flicker of paint: ink to field, or back, on a dissolve.
    override var isEnabled: Bool {
        didSet {
            guard isEnabled != oldValue, Theme.motion, window != nil else { return }
            UIView.transition(with: self, duration: 0.18, options: [.transitionCrossDissolve, .allowUserInteraction]) {
                self.setNeedsUpdateConfiguration()
                self.layoutIfNeeded()
            }
        }
    }

    private func press(_ down: Bool) {
        let scale: CGAffineTransform = down ? CGAffineTransform(scaleX: 0.985, y: 0.985) : .identity
        guard Theme.motion, !down else { transform = scale; return }
        UIView.animate(withDuration: 0.16, delay: 0, options: [.beginFromCurrentState, .curveEaseOut]) { self.transform = scale }
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }
}

final class HairlineView: UIView {
    init(color: UIColor = Theme.rule) {
        super.init(frame: .zero)
        backgroundColor = color
        heightAnchor.constraint(equalToConstant: 1 / UIScreen.main.scale).isActive = true
    }
    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }
}

final class GroupView: UIView {
    let stack = UIStackView.vertical()
    private var hasRows = false

    init() {
        super.init(frame: .zero)
        layer.cornerRadius = 16
        layer.cornerCurve = .continuous
        layer.borderWidth = 1 / UIScreen.main.scale
        layer.borderColor = Theme.rule.cgColor
        clipsToBounds = true
        addSubview(stack)
        stack.pin(to: self)
        registerForTraitChanges([UITraitUserInterfaceStyle.self, SurfaceTrait.self]) { (view: GroupView, _: UITraitCollection) in
            view.updateBorderColor()
        }
    }

    func addRow(_ row: UIView) {
        if hasRows { stack.addArrangedSubview(HairlineView(color: Theme.hair)) }
        stack.addArrangedSubview(row)
        hasRows = true
    }

    private func updateBorderColor() {
        layer.borderColor = Theme.rule.resolvedColor(with: traitCollection).cgColor
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }
}

/// Every trailing mark in the app — the chevron on a row that leads somewhere,
/// the checkmark on one that is already chosen or already here — is drawn at
/// one size and one weight. A row's mark is flush with the row's trailing
/// margin, so marks line up down a column of mixed rows.
enum RowAccessory {
    static let symbol = UIImage.SymbolConfiguration(pointSize: 14, weight: .semibold)
    /// What every row keeps between its content and its trailing edge.
    static let margin: CGFloat = 16
}

final class RowButton: UIControl {
    let nameLabel = UILabel.label(font: Theme.ui())
    let noteLabel = UILabel.label(font: Theme.ui(12), color: Theme.faint)
    let valueLabel = UILabel.label(font: Theme.ui(14), color: Theme.muted)
    let accessoryView = UIImageView()
    let content = UIStackView.horizontal(spacing: 12)
    private let names = UIStackView.vertical(spacing: 1)

    init(name: String, note: String? = nil, value: String? = nil, accessory symbol: String? = nil) {
        super.init(frame: .zero)
        nameLabel.text = name
        noteLabel.text = note
        noteLabel.isHidden = note == nil
        valueLabel.text = value
        valueLabel.textAlignment = .right
        valueLabel.setContentCompressionResistancePriority(.required, for: .horizontal)
        valueLabel.setContentHuggingPriority(.required, for: .horizontal)
        names.setContentHuggingPriority(.defaultLow, for: .horizontal)
        accessoryView.contentMode = .center
        accessoryView.tintColor = Theme.ink
        accessoryView.isHidden = true
        accessoryView.setContentHuggingPriority(.required, for: .horizontal)
        accessoryView.setContentCompressionResistancePriority(.required, for: .horizontal)
        names.addArrangedSubview(nameLabel)
        names.addArrangedSubview(noteLabel)
        content.alignment = .center
        content.addArrangedSubview(names)
        content.addArrangedSubview(valueLabel)
        content.addArrangedSubview(accessoryView)
        // The row is the control; what is drawn in it is not. Without this the
        // hit test lands on the inner stack, the touch reaches the row only by
        // walking the responder chain, and a scroll view's delayed delivery
        // loses it — every row in a sheet or in Preferences was inert.
        content.isUserInteractionEnabled = false
        addSubview(content)
        content.pin(to: self, insets: UIEdgeInsets(top: 9, left: RowAccessory.margin, bottom: 9, right: RowAccessory.margin))
        heightAnchor.constraint(greaterThanOrEqualToConstant: 54).isActive = true
        isAccessibilityElement = true
        accessibilityLabel = name
        accessibilityValue = value
        accessibilityTraits = .button
        setAccessory(symbol)
        addTarget(self, action: #selector(touchDown), for: [.touchDown, .touchDragEnter])
        addTarget(self, action: #selector(touchUp), for: [.touchUpInside, .touchCancel, .touchDragExit])
    }

    /// The trailing mark: a checkmark for a chosen row, a chevron for a way on.
    func setAccessory(_ symbolName: String?, tint: UIColor = Theme.ink) {
        guard let symbolName else { accessoryView.image = nil; accessoryView.isHidden = true; return }
        accessoryView.tintColor = tint
        accessoryView.image = UIImage(systemName: symbolName, withConfiguration: RowAccessory.symbol)
        accessoryView.isHidden = false
    }

    override var isEnabled: Bool {
        didSet {
            nameLabel.textColor = isEnabled ? Theme.ink : Theme.faint
            valueLabel.textColor = isEnabled ? Theme.muted : Theme.faint
        }
    }

    @objc private func touchDown() { backgroundColor = Theme.hair }
    @objc private func touchUp() { backgroundColor = .clear }
    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }
}

/// One thing the reader can keep on this device — an edition, a day of audio.
/// The row is in exactly one of six states at a time and says which in words;
/// while it is working, a hairline of ink along its foot carries the progress.
/// Nothing about it flips: every state change is a short cross-dissolve.
final class DownloadRow: UIControl {
    enum Phase: Equatable {
        /// Before we know: no action, nothing to tap.
        case waiting(String)
        /// Not here yet. The detail is what it would cost.
        case available(String)
        /// Bytes moving. A nil fraction is work with no measure — the checking
        /// and the putting away at the end.
        case working(String, Double?)
        case installed(String)
        case update(String)
        case failed(String)
    }

    let nameLabel = UILabel.label(font: Theme.ui())
    let detailLabel = UILabel.label(font: Theme.ui(12, tabular: true), color: Theme.faint, lines: 2)
    private let actionLabel = UILabel.label(font: Theme.ui(14, weight: .semibold), color: Theme.ink, lines: 1)
    private let mark = UIImageView()
    private let content = UIStackView.horizontal(spacing: 12)
    private let track = UIView()
    private let fill = UIView()
    private var fillWidth: NSLayoutConstraint?
    private var pulsing = false
    private(set) var phase: Phase = .waiting("")

    init(name: String, phase: Phase = .waiting("Checking this device…")) {
        super.init(frame: .zero)
        nameLabel.text = name
        actionLabel.textAlignment = .right
        for tight in [actionLabel, mark] {
            tight.setContentCompressionResistancePriority(.required, for: .horizontal)
            tight.setContentHuggingPriority(.required, for: .horizontal)
        }
        mark.contentMode = .center
        mark.tintColor = Theme.ink
        mark.isHidden = true
        let names = UIStackView.vertical([nameLabel, detailLabel], spacing: 2)
        names.setContentHuggingPriority(.defaultLow, for: .horizontal)
        content.alignment = .center
        content.addArrangedSubview(names)
        content.addArrangedSubview(actionLabel)
        content.addArrangedSubview(mark)
        // The row is the control, the same as RowButton: a scroll view's delayed
        // delivery loses a touch that lands on an inner view instead.
        content.isUserInteractionEnabled = false
        addSubview(content)
        // The same trailing margin as RowButton, so the checkmark on a
        // downloaded row sits exactly where the chevron and checkmark on every
        // other row sit.
        content.pin(to: self, insets: UIEdgeInsets(top: 11, left: RowAccessory.margin, bottom: 14, right: RowAccessory.margin))
        heightAnchor.constraint(greaterThanOrEqualToConstant: 62).isActive = true

        track.backgroundColor = Theme.hair
        track.layer.cornerRadius = 1
        track.clipsToBounds = true
        track.alpha = 0
        track.isUserInteractionEnabled = false
        fill.backgroundColor = Theme.ink
        addSubview(track)
        track.addSubview(fill)
        track.translatesAutoresizingMaskIntoConstraints = false
        fill.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            track.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 16),
            track.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -16),
            track.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -7),
            track.heightAnchor.constraint(equalToConstant: 2),
            fill.leadingAnchor.constraint(equalTo: track.leadingAnchor),
            fill.topAnchor.constraint(equalTo: track.topAnchor),
            fill.bottomAnchor.constraint(equalTo: track.bottomAnchor),
        ])
        setFraction(0, animated: false)

        isAccessibilityElement = true
        accessibilityLabel = name
        accessibilityTraits = .button
        addTarget(self, action: #selector(touchDown), for: [.touchDown, .touchDragEnter])
        addTarget(self, action: #selector(touchUp), for: [.touchUpInside, .touchCancel, .touchDragExit])
        self.phase = phase
        paint()
    }

    /// Moves the row to a state. A tick inside one download is a readout, so it
    /// is set straight; a real change of state is dissolved.
    func set(_ next: Phase, animated: Bool = true) {
        let previous = phase
        guard next != previous else { return }
        phase = next
        if previous.isWorking, next.isWorking {
            // A percentage is a readout, not a change of state: it is set in
            // tabular figures under a still label, the way a clock is.
            detailLabel.text = next.detail
            accessibilityValue = next.detail
            setFraction(next.fraction, animated: true)
            return
        }
        let live = animated && Theme.motion && window != nil
        if live {
            UIView.transition(with: content, duration: 0.22, options: [.transitionCrossDissolve, .allowUserInteraction]) { self.paint() }
        } else {
            paint()
        }
        if next.isWorking { setFraction(next.fraction, animated: false) }
        showTrack(next.isWorking, animated: live, completed: previous.isWorking && next.isSettled)
    }

    private func paint() {
        nameLabel.textColor = phase.isActionable ? Theme.ink : Theme.faint
        detailLabel.text = phase.detail
        detailLabel.textColor = phase.isLoud ? Theme.ink : (phase.isSettled ? Theme.muted : Theme.faint)
        detailLabel.font = phase.isLoud ? Theme.ui(12, weight: .semibold) : Theme.ui(12, tabular: true)
        actionLabel.text = phase.action
        actionLabel.isHidden = phase.action == nil
        actionLabel.textColor = Theme.ink
        if let symbol = phase.mark {
            mark.image = UIImage(systemName: symbol, withConfiguration: RowAccessory.symbol)
            mark.isHidden = false
        } else {
            mark.image = nil
            mark.isHidden = true
        }
        isEnabled = phase.isActionable
        accessibilityValue = phase.detail
        accessibilityHint = phase.hint
    }

    private func showTrack(_ visible: Bool, animated: Bool, completed: Bool) {
        if visible {
            guard track.alpha < 1 else { return }
            guard animated else { track.alpha = 1; return }
            UIView.animate(withDuration: 0.2, delay: 0, options: [.beginFromCurrentState, .allowUserInteraction]) { self.track.alpha = 1 }
            return
        }
        guard track.alpha > 0 else { return }
        stopPulse()
        // A finished download runs its line out to the end before the line goes.
        if completed { setFraction(1, animated: animated) }
        guard animated else { track.alpha = 0; setFraction(0, animated: false); return }
        UIView.animate(withDuration: 0.3, delay: completed ? 0.26 : 0, options: [.beginFromCurrentState, .allowUserInteraction]) {
            self.track.alpha = 0
        } completion: { _ in
            guard self.track.alpha == 0 else { return }
            self.setFraction(0, animated: false)
        }
    }

    /// A nil fraction fills the line and breathes it: work is happening, and
    /// how much of it is left is not ours to claim.
    private func setFraction(_ value: Double?, animated: Bool) {
        guard let value else { applyFraction(1, animated: animated); startPulse(); return }
        stopPulse()
        applyFraction(value, animated: animated)
    }

    private func applyFraction(_ value: Double, animated: Bool) {
        fillWidth?.isActive = false
        // A zero multiplier is not a constraint the engine will take.
        let width = fill.widthAnchor.constraint(equalTo: track.widthAnchor, multiplier: max(0.0001, min(1, value)))
        width.isActive = true
        fillWidth = width
        guard animated, Theme.motion, window != nil else { track.layoutIfNeeded(); return }
        UIView.animate(withDuration: 0.3, delay: 0, options: [.beginFromCurrentState, .curveEaseInOut, .allowUserInteraction]) {
            self.track.layoutIfNeeded()
        }
    }

    private func startPulse() {
        guard !pulsing else { return }
        pulsing = true
        guard Theme.motion else { fill.alpha = 0.55; return }
        UIView.animate(withDuration: 0.85, delay: 0, options: [.autoreverse, .repeat, .curveEaseInOut, .allowUserInteraction]) {
            self.fill.alpha = 0.3
        }
    }

    private func stopPulse() {
        guard pulsing else { return }
        pulsing = false
        fill.layer.removeAllAnimations()
        fill.alpha = 1
    }

    @objc private func touchDown() { guard phase.isActionable else { return }; backgroundColor = Theme.hair }
    @objc private func touchUp() { backgroundColor = .clear }
    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }
}

extension DownloadRow.Phase {
    var detail: String {
        switch self {
        case .waiting(let text), .available(let text), .installed(let text), .update(let text), .failed(let text): text
        case .working(let text, _): text
        }
    }

    var action: String? {
        switch self {
        case .waiting: nil
        case .available: "Download"
        case .working: "Cancel"
        case .installed: nil
        case .update: "Update"
        case .failed: "Try again"
        }
    }

    var mark: String? {
        switch self {
        case .installed: "checkmark"
        case .failed: "exclamationmark.triangle"
        default: nil
        }
    }

    var hint: String? {
        switch self {
        case .available, .update: "Downloads it to this device"
        case .working: "Stops this download"
        case .installed: "Removes it from this device"
        case .failed: "Tries the download again"
        case .waiting: nil
        }
    }

    var isWorking: Bool { if case .working = self { true } else { false } }
    var isSettled: Bool { if case .installed = self { true } else { false } }
    var isLoud: Bool { if case .failed = self { true } else { false } }
    var isActionable: Bool { if case .waiting = self { false } else { true } }
    var fraction: Double? { if case .working(_, let value) = self { value } else { nil } }
}

/// Ink track, paper thumb, on every surface. The stock on-state in night mode
/// is a near-white track under a white thumb, which is nothing at all.
final class ThemedSwitch: UISwitch {
    override init(frame: CGRect) {
        super.init(frame: frame)
        onTintColor = Theme.ink
        addTarget(self, action: #selector(syncThumb), for: .valueChanged)
        registerForTraitChanges([UITraitUserInterfaceStyle.self, SurfaceTrait.self]) { (toggle: ThemedSwitch, _: UITraitCollection) in
            toggle.syncThumb()
        }
        syncThumb()
    }

    override var isOn: Bool {
        get { super.isOn }
        set { super.isOn = newValue; syncThumb() }
    }

    override func setOn(_ on: Bool, animated: Bool) {
        super.setOn(on, animated: animated)
        syncThumb()
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        layer.cornerRadius = bounds.height / 2
    }

    @objc private func syncThumb() {
        let on = super.isOn
        onTintColor = Theme.ink
        thumbTintColor = on ? Theme.paper : Theme.faint
        tintColor = Theme.paper
        layer.borderWidth = 1 / UIScreen.main.scale
        layer.borderColor = (on ? Theme.ink : Theme.field).resolvedColor(with: traitCollection).cgColor
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }
}

final class SwitchRow: UIControl {
    let toggle: UISwitch = ThemedSwitch()
    let nameLabel = UILabel.label(font: Theme.ui())
    let noteLabel = UILabel.label(font: Theme.ui(12), color: Theme.faint)

    init(name: String, note: String? = nil) {
        super.init(frame: .zero)
        nameLabel.text = name
        noteLabel.text = note
        noteLabel.isHidden = note == nil
        toggle.isAccessibilityElement = false
        toggle.setContentHuggingPriority(.required, for: .horizontal)
        toggle.addTarget(self, action: #selector(syncAccessibility), for: .valueChanged)
        let labels = UIStackView.vertical([nameLabel, noteLabel], spacing: 1)
        let row = UIStackView.horizontal([labels, toggle], spacing: 12)
        row.alignment = .center
        row.isUserInteractionEnabled = true
        addSubview(row)
        row.pin(to: self, insets: UIEdgeInsets(top: 9, left: 16, bottom: 9, right: 16))
        heightAnchor.constraint(greaterThanOrEqualToConstant: 54).isActive = true
        isAccessibilityElement = true
        accessibilityLabel = [name, note].compactMap { $0 }.joined(separator: ", ")
        accessibilityTraits = .button
        addTarget(self, action: #selector(rowTapped), for: .touchUpInside)
        syncAccessibility()
    }

    /// Everything but the switch is the row, so a tap on the name reaches this
    /// control rather than the stack that happens to be drawn over it. The
    /// switch keeps its own touches: it is still a thing you can drag.
    override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
        guard let hit = super.hitTest(point, with: event) else { return nil }
        return hit.isDescendant(of: toggle) ? hit : self
    }

    @objc private func rowTapped() {
        toggle.setOn(!toggle.isOn, animated: Theme.motion)
        toggle.sendActions(for: .valueChanged)
        syncAccessibility()
    }

    @objc private func syncAccessibility() {
        accessibilityValue = toggle.isOn ? "1" : "0"
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }
}

/// The web's segmented control: a hairline track with 4pt of padding and a
/// filled face under the chosen segment. Buttons in a stack rather than a
/// UISegmentedControl, whose resizable background images are read as per-segment
/// content insets and eat a long title like "System".
final class SegmentedPicker: UIControl {
    private let track = UIStackView.horizontal(spacing: 4)
    private var segments: [UIButton] = []

    private var index = 0

    var selectedSegmentIndex: Int {
        get { index }
        set { guard newValue != index else { return }; index = newValue; paint(animated: false) }
    }

    init(items: [String]) {
        super.init(frame: .zero)
        layer.cornerRadius = 13
        layer.cornerCurve = .continuous
        layer.borderWidth = 1 / UIScreen.main.scale
        layer.borderColor = Theme.rule.resolvedColor(with: traitCollection).cgColor
        registerForTraitChanges([UITraitUserInterfaceStyle.self, SurfaceTrait.self]) { (picker: SegmentedPicker, _: UITraitCollection) in
            picker.layer.borderColor = Theme.rule.resolvedColor(with: picker.traitCollection).cgColor
            picker.paint(animated: false)
        }
        track.distribution = .fillEqually
        for (position, item) in items.enumerated() {
            let button = segment(item)
            button.addAction(UIAction { [weak self] _ in self?.pick(position) }, for: .touchUpInside)
            segments.append(button)
            track.addArrangedSubview(button)
        }
        addSubview(track)
        track.pin(to: self, insets: UIEdgeInsets(top: 4, left: 4, bottom: 4, right: 4))
        paint(animated: false)
    }

    private func segment(_ title: String) -> UIButton {
        let button = UIButton(type: .custom)
        var configuration = UIButton.Configuration.plain()
        configuration.title(title, font: Theme.ui(14))
        configuration.background.cornerRadius = 10
        configuration.contentInsets = NSDirectionalEdgeInsets(top: 0, leading: 4, bottom: 0, trailing: 4)
        button.configuration = configuration
        button.titleLabel?.adjustsFontSizeToFitWidth = true
        button.titleLabel?.minimumScaleFactor = 0.8
        button.heightAnchor.constraint(equalToConstant: 38).isActive = true
        button.isAccessibilityElement = true
        button.accessibilityLabel = title
        return button
    }

    private func pick(_ next: Int) {
        guard next != index else { return }
        index = next
        paint(animated: true)
        UISelectionFeedbackGenerator().selectionChanged()
        sendActions(for: .valueChanged)
    }

    private func paint(animated: Bool) {
        let apply = {
            for (position, button) in self.segments.enumerated() {
                guard var configuration = button.configuration else { continue }
                let on = position == self.index
                configuration.background.backgroundColor = on ? Theme.ink : .clear
                configuration.baseForegroundColor = on ? Theme.paper : Theme.muted
                button.configuration = configuration
                button.accessibilityTraits = on ? [.button, .selected] : .button
            }
        }
        guard animated, Theme.motion else { apply(); return }
        UIView.transition(with: self, duration: 0.15, options: [.transitionCrossDissolve, .allowUserInteraction]) {
            apply()
            self.layoutIfNeeded()
        }
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }
}

final class PageHeaderView: UIView {
    private(set) var ledeLabel: UILabel?
    init(caption: String, title: String, lede: String? = nil) {
        super.init(frame: .zero)
        let captionLabel = UILabel.label(caption.uppercased(), font: Theme.ui(11), color: Theme.faint)
        captionLabel.letterSpacing(0.12)
        let titleLabel = UILabel.label(title, font: Theme.ui(26, weight: .semibold))
        var views: [UIView] = [captionLabel, titleLabel]
        if let lede {
            let ledeLabel = UILabel.label(lede, font: Theme.ui(15), color: Theme.muted, lines: 0)
            self.ledeLabel = ledeLabel
            views.append(ledeLabel)
        }
        let stack = UIStackView.vertical(views, spacing: 8)
        stack.setCustomSpacing(18, after: captionLabel)
        addSubview(stack)
        stack.pin(to: self)
    }
    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }
}

extension UIView {
    /// A view joining or leaving the page — a pill for a chapter that has audio,
    /// a line that only some days have — fades as its room opens or closes,
    /// rather than being there and then not. Nothing happens when it is already
    /// where it is being asked to go.
    func setHidden(_ hidden: Bool, animated: Bool = true) {
        guard isHidden != hidden else { return }
        guard animated, Theme.motion, window != nil else { isHidden = hidden; alpha = 1; return }
        if !hidden { alpha = 0 }
        UIView.animate(withDuration: 0.22, delay: 0, options: [.beginFromCurrentState, .curveEaseInOut]) {
            self.isHidden = hidden
            self.alpha = hidden ? 0 : 1
            self.superview?.layoutIfNeeded()
        }
    }
}

extension UILabel {
    /// Words that change under the reader's eye dissolve rather than flip.
    /// Nothing happens at all when the words are the same.
    func setText(_ next: String?, animated: Bool = true) {
        guard text != next else { return }
        guard animated, Theme.motion, window != nil else { text = next; return }
        UIView.transition(with: self, duration: 0.22, options: [.transitionCrossDissolve, .allowUserInteraction]) { self.text = next }
    }

    func letterSpacing(_ em: CGFloat) {
        guard let text else { return }
        attributedText = NSAttributedString(string: text, attributes: [.kern: font.pointSize * em])
    }
}

extension UIViewController {
    func showError(_ error: Error) {
        let alert = UIAlertController(title: nil, message: error.localizedDescription, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "Done", style: .default))
        present(alert, animated: true)
    }

    func showMessage(_ message: String) {
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "Done", style: .default))
        present(alert, animated: true)
    }
}
