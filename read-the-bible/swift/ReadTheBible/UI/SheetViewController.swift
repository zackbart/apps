import UIKit

class SheetViewController: UIViewController {
    let sheet = UIView()
    let contentStack = UIStackView.vertical(spacing: 18)
    let titleLabel = UILabel.label(font: Theme.ui(22, weight: .semibold), lines: 0)
    let bodyScroll = UIScrollView()
    let footer = UIStackView.vertical(spacing: 8)
    private let scrim = UIControl()
    private let handle = UIView()
    private let heightRatio: CGFloat
    private var lightDim = false

    init(title: String, heightRatio: CGFloat = 0.72) {
        self.heightRatio = heightRatio
        super.init(nibName: nil, bundle: nil)
        titleLabel.text = title
        modalPresentationStyle = .overFullScreen
        modalTransitionStyle = .crossDissolve
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .clear
        scrim.backgroundColor = UIColor.black.withAlphaComponent(Theme.resolvedSurface == .night ? 0.62 : 0.36)
        scrim.addTarget(self, action: #selector(close), for: .touchUpInside)
        view.addSubview(scrim)
        scrim.pin(to: view)

        sheet.backgroundColor = Theme.paper
        sheet.layer.cornerRadius = 12
        sheet.layer.cornerCurve = .continuous
        sheet.layer.maskedCorners = [.layerMinXMinYCorner, .layerMaxXMinYCorner]
        view.addSubview(sheet)
        sheet.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            sheet.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            sheet.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            sheet.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            sheet.topAnchor.constraint(greaterThanOrEqualTo: view.safeAreaLayoutGuide.topAnchor, constant: 24),
            sheet.heightAnchor.constraint(equalTo: view.heightAnchor, multiplier: heightRatio),
            sheet.heightAnchor.constraint(lessThanOrEqualTo: view.heightAnchor, multiplier: 0.88),
        ])

        handle.backgroundColor = Theme.field
        handle.layer.cornerRadius = 2.5
        handle.translatesAutoresizingMaskIntoConstraints = false
        sheet.addSubview(handle)
        NSLayoutConstraint.activate([
            handle.topAnchor.constraint(equalTo: sheet.topAnchor, constant: 8),
            handle.centerXAnchor.constraint(equalTo: sheet.centerXAnchor),
            handle.widthAnchor.constraint(equalToConstant: 36), handle.heightAnchor.constraint(equalToConstant: 5),
        ])

        let head = UIView()
        head.addSubview(titleLabel)
        titleLabel.pin(to: head, insets: UIEdgeInsets(top: 24, left: 20, bottom: 18, right: 20))
        let headerRule = HairlineView()
        let footRule = HairlineView()
        let shell = UIStackView.vertical([head, headerRule, bodyScroll, footRule, footer])
        sheet.addSubview(shell)
        shell.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            shell.topAnchor.constraint(equalTo: handle.bottomAnchor, constant: 4),
            shell.leadingAnchor.constraint(equalTo: sheet.leadingAnchor), shell.trailingAnchor.constraint(equalTo: sheet.trailingAnchor),
            shell.bottomAnchor.constraint(equalTo: sheet.safeAreaLayoutGuide.bottomAnchor),
        ])
        bodyScroll.addSubview(contentStack)
        contentStack.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            contentStack.topAnchor.constraint(equalTo: bodyScroll.contentLayoutGuide.topAnchor, constant: 20),
            contentStack.leadingAnchor.constraint(equalTo: bodyScroll.frameLayoutGuide.leadingAnchor, constant: 20),
            contentStack.trailingAnchor.constraint(equalTo: bodyScroll.frameLayoutGuide.trailingAnchor, constant: -20),
            contentStack.bottomAnchor.constraint(equalTo: bodyScroll.contentLayoutGuide.bottomAnchor, constant: -20),
        ])
        footer.isLayoutMarginsRelativeArrangement = true
        footer.layoutMargins = UIEdgeInsets(top: 16, left: 20, bottom: 8, right: 20)

        let pan = UIPanGestureRecognizer(target: self, action: #selector(pan(_:)))
        sheet.addGestureRecognizer(pan)
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        sheet.transform = CGAffineTransform(translationX: 0, y: view.bounds.height)
        scrim.alpha = 0
        let animator = UIViewPropertyAnimator(duration: UIAccessibility.isReduceMotionEnabled ? 0 : 0.45, timingParameters: Theme.sheetEase)
        animator.addAnimations { self.sheet.transform = .identity; self.scrim.alpha = self.lightDim ? 0.42 : 1 }
        animator.startAnimation()
    }

    @objc func close() {
        let animator = UIViewPropertyAnimator(duration: UIAccessibility.isReduceMotionEnabled ? 0 : 0.32, timingParameters: Theme.sheetEase)
        animator.addAnimations { self.sheet.transform = CGAffineTransform(translationX: 0, y: self.view.bounds.height); self.scrim.alpha = 0 }
        animator.addCompletion { _ in self.dismiss(animated: false) }
        animator.startAnimation()
    }

    func setLightDim(_ enabled: Bool) {
        lightDim = enabled
        if viewIfLoaded?.window != nil { scrim.alpha = enabled ? 0.42 : 1 }
    }

    @objc private func pan(_ gesture: UIPanGestureRecognizer) {
        let y = max(0, gesture.translation(in: view).y)
        if gesture.state == .changed { sheet.transform = CGAffineTransform(translationX: 0, y: y) }
        if gesture.state == .ended || gesture.state == .cancelled {
            if y > 120 || gesture.velocity(in: view).y > 900 { close() }
            else { UIView.animate(withDuration: UIAccessibility.isReduceMotionEnabled ? 0 : 0.25) { self.sheet.transform = .identity } }
        }
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }
}

final class ChoiceSheetViewController: SheetViewController {
    init(title: String, choices: [(String, String)], selected: String?, action: @escaping (String) -> Void) {
        super.init(title: title)
        for (id, label) in choices {
            let row = RowButton(name: label, value: id == selected ? "✓" : "")
            row.addAction(UIAction { [weak self] _ in action(id); self?.close() }, for: .touchUpInside)
            contentStack.addArrangedSubview(row)
            contentStack.addArrangedSubview(HairlineView())
        }
    }
    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }
}
