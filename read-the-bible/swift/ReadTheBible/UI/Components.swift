import UIKit

final class ActionButton: UIButton {
    init(_ title: String, hollow: Bool = false) {
        super.init(frame: .zero)
        configuration = .plain()
        configuration?.title = title
        configuration?.baseForegroundColor = hollow ? Theme.ink : Theme.paper
        configuration?.background.backgroundColor = hollow ? .clear : Theme.ink
        configuration?.background.strokeColor = hollow ? Theme.field : .clear
        configuration?.background.strokeWidth = hollow ? 1 : 0
        configuration?.background.cornerRadius = 22
        configuration?.contentInsets = NSDirectionalEdgeInsets(top: 0, leading: 18, bottom: 0, trailing: 18)
        titleLabel?.font = Theme.ui(15, weight: .medium)
        heightAnchor.constraint(greaterThanOrEqualToConstant: 44).isActive = true
        titleLabel?.numberOfLines = 0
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
        registerForTraitChanges([UITraitUserInterfaceStyle.self]) { (view: GroupView, _: UITraitCollection) in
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
    let noteLabel = UILabel.label(font: Theme.ui(11), color: Theme.faint)
    let valueLabel = UILabel.label(font: Theme.ui(13), color: Theme.muted)
    let content = UIStackView.horizontal(spacing: 12)
    private let names = UIStackView.vertical(spacing: 1)

    init(name: String, note: String? = nil, value: String? = nil) {
        super.init(frame: .zero)
        nameLabel.text = name
        noteLabel.text = note
        noteLabel.isHidden = note == nil
        valueLabel.text = value
        valueLabel.textAlignment = .right
        valueLabel.setContentCompressionResistancePriority(.required, for: .horizontal)
        names.addArrangedSubview(nameLabel)
        names.addArrangedSubview(noteLabel)
        content.alignment = .center
        content.addArrangedSubview(names)
        content.addArrangedSubview(valueLabel)
        addSubview(content)
        content.pin(to: self, insets: UIEdgeInsets(top: 8, left: 16, bottom: 8, right: 16))
        heightAnchor.constraint(greaterThanOrEqualToConstant: 54).isActive = true
        isAccessibilityElement = true
        accessibilityLabel = name
        accessibilityValue = value
        addTarget(self, action: #selector(touchDown), for: [.touchDown, .touchDragEnter])
        addTarget(self, action: #selector(touchUp), for: [.touchUpInside, .touchCancel, .touchDragExit])
    }

    @objc private func touchDown() { backgroundColor = Theme.hair }
    @objc private func touchUp() { backgroundColor = .clear }
    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }
}

final class SwitchRow: UIView {
    let toggle = UISwitch()
    let nameLabel = UILabel.label(font: Theme.ui())
    let noteLabel = UILabel.label(font: Theme.ui(11), color: Theme.faint)

    init(name: String, note: String? = nil) {
        super.init(frame: .zero)
        nameLabel.text = name
        noteLabel.text = note
        noteLabel.isHidden = note == nil
        toggle.onTintColor = Theme.ink
        let labels = UIStackView.vertical([nameLabel, noteLabel], spacing: 1)
        let row = UIStackView.horizontal([labels, toggle], spacing: 12)
        row.alignment = .center
        addSubview(row)
        row.pin(to: self, insets: UIEdgeInsets(top: 8, left: 16, bottom: 8, right: 12))
        heightAnchor.constraint(greaterThanOrEqualToConstant: 54).isActive = true
    }
    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }
}

final class PillSegmentedControl: UISegmentedControl {
    override init(items: [Any]?) {
        super.init(items: items)
        selectedSegmentTintColor = Theme.ink
        backgroundColor = .clear
        setTitleTextAttributes([.font: Theme.ui(12), .foregroundColor: Theme.muted], for: .normal)
        setTitleTextAttributes([.font: Theme.ui(12), .foregroundColor: Theme.paper], for: .selected)
        heightAnchor.constraint(equalToConstant: 40).isActive = true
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
