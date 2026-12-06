import UIKit

final class BudgetBarView: UIView {
    private let fill = UIView()
    private var widthConstraint: NSLayoutConstraint!

    override init(frame: CGRect) {
        super.init(frame: frame)
        backgroundColor = EaterTheme.forest.withAlphaComponent(0.13)
        layer.cornerRadius = 7
        layer.cornerCurve = .continuous
        clipsToBounds = true
        fill.backgroundColor = EaterTheme.forest
        addSubview(fill)
        fill.translatesAutoresizingMaskIntoConstraints = false
        widthConstraint = fill.widthAnchor.constraint(equalToConstant: 0)
        NSLayoutConstraint.activate([
            fill.leadingAnchor.constraint(equalTo: leadingAnchor),
            fill.topAnchor.constraint(equalTo: topAnchor),
            fill.bottomAnchor.constraint(equalTo: bottomAnchor),
            widthConstraint,
            heightAnchor.constraint(equalToConstant: 14),
        ])
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    func set(consumed: Double, budget: Double, animated: Bool) {
        layoutIfNeeded()
        let ratio = budget > 0 ? min(max(consumed / budget, 0), 1) : 0
        fill.backgroundColor = consumed > budget && budget > 0 ? EaterTheme.coral : EaterTheme.forest
        widthConstraint.constant = bounds.width * ratio
        guard animated && !UIAccessibility.isReduceMotionEnabled else { layoutIfNeeded(); return }
        UIView.animate(withDuration: 0.7, delay: 0, options: [.curveEaseOut, .beginFromCurrentState]) { self.layoutIfNeeded() }
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        fill.layer.cornerRadius = bounds.height / 2
    }
}
