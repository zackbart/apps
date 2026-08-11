import UIKit

final class AboutViewController: UIViewController {
    private let scroll = UIScrollView()
    private let column = UIStackView.vertical(spacing: 0)
    private let planStack = UIStackView.vertical(spacing: 0)
    private let saveButton = ActionButton("Save active plan")
    private var profile: Profile?
    private var selectedPlanID: String?
    private var restartRequestID: String?

    override func viewDidLoad() {
        super.viewDidLoad()
        configure()
        reload()
    }

    private func configure() {
        view.backgroundColor = Theme.paper
        view.addSubview(scroll); scroll.pin(to: view)
        scroll.addSubview(column)
        column.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            column.topAnchor.constraint(equalTo: scroll.contentLayoutGuide.topAnchor, constant: 20),
            column.leadingAnchor.constraint(equalTo: scroll.frameLayoutGuide.leadingAnchor, constant: 22),
            column.trailingAnchor.constraint(equalTo: scroll.frameLayoutGuide.trailingAnchor, constant: -22),
            column.bottomAnchor.constraint(equalTo: scroll.contentLayoutGuide.bottomAnchor, constant: -56),
        ])
        column.addArrangedSubview(PageHeaderView(caption: "The method", title: "About", lede: "A small app for reading the Bible every day, on a plan that keeps your place."))
        column.setCustomSpacing(30, after: column.arrangedSubviews.last!)
        let steps = [
            ("Choose a plan.", "Five curated plans. One cycles indefinitely; four have a last day."),
            ("Read today’s chapters.", "They are ready when you open the app, and the same on every device."),
            ("Come back tomorrow.", "Miss a day and you can move your place back — nothing is lost."),
            ("Change your mind.", "Switch plans and the one you leave stops where it is, waiting."),
        ]
        let stepsStack = UIStackView.vertical(spacing: 0)
        stepsStack.addArrangedSubview(HairlineView())
        for (index, item) in steps.enumerated() {
            let number = UILabel.label(String(index + 1), font: Theme.ui(11), color: Theme.faint)
            number.textAlignment = .left
            number.translatesAutoresizingMaskIntoConstraints = false
            number.widthAnchor.constraint(equalToConstant: 26).isActive = true
            let copy = NSMutableAttributedString(string: item.0 + " ", attributes: [.font: Theme.ui(15, weight: .semibold), .foregroundColor: Theme.ink])
            copy.append(NSAttributedString(string: item.1, attributes: [.font: Theme.ui(), .foregroundColor: Theme.muted]))
            let label = UILabel.label(lines: 0); label.attributedText = copy
            let row = UIStackView.horizontal([number, label], spacing: 12); row.alignment = .top
            row.isLayoutMarginsRelativeArrangement = true
            row.layoutMargins = UIEdgeInsets(top: 13, left: 0, bottom: 13, right: 0)
            stepsStack.addArrangedSubview(row)
            stepsStack.addArrangedSubview(HairlineView())
        }
        column.addArrangedSubview(stepsStack)
        column.setCustomSpacing(32, after: stepsStack)
        let caption = UILabel.label("THE PLANS", font: Theme.ui(11), color: Theme.faint); caption.letterSpacing(0.12)
        column.addArrangedSubview(caption); column.setCustomSpacing(10, after: caption)
        column.addArrangedSubview(planStack); column.setCustomSpacing(14, after: planStack)
        saveButton.isEnabled = false
        saveButton.addTarget(self, action: #selector(savePlan), for: .touchUpInside)
        column.addArrangedSubview(saveButton); column.setCustomSpacing(42, after: saveButton)
        column.addArrangedSubview(UILabel.label("Scripture text and audio credits match the web edition. On today’s reading, Aa sets the Bible version and type.", font: Theme.ui(11), color: Theme.faint, lines: 0))
    }

    func reload() {
        Task { @MainActor in
            do {
                profile = try await APIClient.shared.profile()
                selectedPlanID = profile?.plan?.id
                renderPlans(profile?.planStates ?? PlanCatalogFallback.plans)
            } catch { renderPlans(PlanCatalogFallback.plans) }
        }
    }

    private func renderPlans(_ plans: [CatalogPlan]) {
        planStack.arrangedSubviews.forEach { $0.removeFromSuperview() }
        for (index, plan) in plans.enumerated() {
            let active = selectedPlanID == plan.id
            let state = active ? "Active · day \(plan.day ?? 1)" : (plan.state == "paused" ? "Paused · day \(plan.day ?? 1)" : plan.duration)
            let row = PlanChoiceRow(name: plan.name, note: state, selected: active)
            row.addAction(UIAction { [weak self] _ in
                guard let self else { return }
                if selectedPlanID != plan.id { UISelectionFeedbackGenerator().selectionChanged() }
                selectedPlanID = plan.id
                renderPlans(plans)
                saveButton.isEnabled = plan.id != profile?.plan?.id
            }, for: .touchUpInside)
            row.info.addAction(UIAction { [weak self] _ in self?.present(PlanDetailViewController(plan: plan), animated: false) }, for: .touchUpInside)
            if index > 0 { planStack.addArrangedSubview(HairlineView()) }
            planStack.addArrangedSubview(row)
        }
    }

    @objc private func savePlan() {
        guard let profile, let selectedPlanID, selectedPlanID != profile.plan?.id else { return }
        saveButton.isEnabled = false; saveButton.setConfiguredTitle("Saving…")
        Task { @MainActor in
            do {
                if profile.planStates.first(where: { $0.id == selectedPlanID })?.state == "finished" {
                    let requestID = restartRequestID ?? UUID().uuidString.lowercased()
                    restartRequestID = requestID
                    try await APIClient.shared.restartPlan(selectedPlanID, revision: profile.planRevision, requestID: requestID)
                    restartRequestID = nil
                } else {
                    try await APIClient.shared.switchPlan(to: selectedPlanID, current: profile.plan?.id, revision: profile.planRevision)
                }
                saveButton.setConfiguredTitle("Saved")
                NotificationCenter.default.post(name: .profileChanged, object: nil)
                reload()
            } catch {
                showError(error)
                saveButton.setConfiguredTitle("Save active plan")
                saveButton.isEnabled = true
                if case APIError.conflict = error { reload() }
            }
        }
    }
}

/// Quiet type, honest target: the label stays Lexend 11 while the button answers
/// to anything within 44pt of it.
private final class InfoButton: UIButton {
    override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
        bounds.insetBy(dx: min(0, (bounds.width - 44) / 2), dy: min(0, (bounds.height - 44) / 2)).contains(point)
    }
}

private final class PlanChoiceRow: UIControl {
    let info = InfoButton()
    private let ring = UIView()
    private let chosen: Bool

    init(name: String, note: String, selected: Bool) {
        chosen = selected
        super.init(frame: .zero)
        backgroundColor = selected ? Theme.hair : .clear
        ring.layer.cornerRadius = 9; ring.layer.borderWidth = 1
        ring.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([ring.widthAnchor.constraint(equalToConstant: 18), ring.heightAnchor.constraint(equalToConstant: 18)])
        if selected {
            let dot = UIView(); dot.backgroundColor = Theme.ink; dot.layer.cornerRadius = 5; ring.addSubview(dot); dot.translatesAutoresizingMaskIntoConstraints = false
            NSLayoutConstraint.activate([dot.widthAnchor.constraint(equalToConstant: 10), dot.heightAnchor.constraint(equalToConstant: 10), dot.centerXAnchor.constraint(equalTo: ring.centerXAnchor), dot.centerYAnchor.constraint(equalTo: ring.centerYAnchor)])
        }
        let labels = UIStackView.vertical([UILabel.label(name, font: Theme.ui(13, weight: .semibold), lines: 2), UILabel.label(note, font: Theme.ui(10), color: Theme.faint)], spacing: 0)
        var configuration = UIButton.Configuration.plain()
        configuration.title("More info", font: Theme.ui(11))
        configuration.baseForegroundColor = Theme.muted
        configuration.contentInsets = NSDirectionalEdgeInsets(top: 8, leading: 14, bottom: 8, trailing: 6)
        info.configuration = configuration
        info.setContentHuggingPriority(.required, for: .horizontal)
        info.setContentCompressionResistancePriority(.required, for: .horizontal)
        let row = UIStackView.horizontal([ring, labels, UIView(), info], spacing: 8); row.alignment = .center; row.isUserInteractionEnabled = true
        addSubview(row); row.pin(to: self, insets: UIEdgeInsets(top: 7, left: 0, bottom: 7, right: 4))
        heightAnchor.constraint(greaterThanOrEqualToConstant: 48).isActive = true
        isAccessibilityElement = true
        accessibilityLabel = "\(name), \(note)"
        accessibilityTraits = selected ? [.button, .selected] : .button
        accessibilityCustomActions = [UIAccessibilityCustomAction(name: "More info") { [weak self] _ in
            self?.info.sendActions(for: .touchUpInside); return true
        }]
        registerForTraitChanges([UITraitUserInterfaceStyle.self, SurfaceTrait.self]) { (row: PlanChoiceRow, _: UITraitCollection) in
            row.updateRing()
        }
        updateRing()
    }

    /// The stack's 7pt margins would clip the button's own slack, so the row
    /// hands over any touch the button is willing to claim.
    override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
        guard !isHidden, isUserInteractionEnabled, self.point(inside: point, with: event) else { return super.hitTest(point, with: event) }
        return info.point(inside: convert(point, to: info), with: event) ? info : super.hitTest(point, with: event)
    }

    private func updateRing() {
        ring.layer.borderColor = (chosen ? Theme.ink : Theme.faint).resolvedColor(with: traitCollection).cgColor
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }
}

/// A row that only states a fact: the same measure as `RowButton` with none of
/// the promises — no flash under the finger, no button trait, nothing to tap.
private final class FactRow: UIView {
    init(name: String, value: String) {
        super.init(frame: .zero)
        let nameLabel = UILabel.label(name, font: Theme.ui())
        nameLabel.setContentHuggingPriority(.defaultLow, for: .horizontal)
        let valueLabel = UILabel.label(value, font: Theme.ui(14), color: Theme.muted)
        valueLabel.textAlignment = .right
        valueLabel.setContentCompressionResistancePriority(.required, for: .horizontal)
        let content = UIStackView.horizontal([nameLabel, valueLabel], spacing: 12)
        content.alignment = .center
        addSubview(content)
        content.pin(to: self, insets: UIEdgeInsets(top: 9, left: 16, bottom: 9, right: 16))
        heightAnchor.constraint(greaterThanOrEqualToConstant: 54).isActive = true
        isAccessibilityElement = true
        accessibilityLabel = name
        accessibilityValue = value
    }
    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }
}

final class PlanDetailViewController: SheetViewController {
    init(plan: CatalogPlan) {
        super.init(title: plan.name)
        contentStack.addArrangedSubview(UILabel.label(plan.blurb, font: Theme.ui(), color: Theme.muted, lines: 0))
        let facts = GroupView()
        facts.addRow(FactRow(name: "Duration", value: plan.duration))
        facts.addRow(FactRow(name: "Shape", value: plan.shape))
        facts.addRow(FactRow(name: "Daily reading", value: plan.dailyLoad))
        contentStack.addArrangedSubview(facts)
        for item in plan.method { contentStack.addArrangedSubview(UILabel.label("•  \(item)", font: Theme.ui(), color: Theme.muted, lines: 0)) }
        let done = ActionButton("Done"); done.addTarget(self, action: #selector(close), for: .touchUpInside); footer.addArrangedSubview(done)
    }
    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }
}
