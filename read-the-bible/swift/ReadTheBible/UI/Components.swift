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
    /// Replaces the title of a configured button without losing its face.
    func setConfiguredTitle(_ string: String, font: UIFont? = nil) {
        guard var configuration else { setTitle(string, for: .normal); return }
        if let font { configuration.title(string, font: font) } else { configuration.title = string }
        self.configuration = configuration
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
        content.pin(to: self, insets: UIEdgeInsets(top: 9, left: 16, bottom: 9, right: 16))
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
        accessoryView.image = UIImage(systemName: symbolName, withConfiguration: UIImage.SymbolConfiguration(pointSize: 14, weight: .semibold))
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

extension UILabel {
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
