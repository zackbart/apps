import SafariServices
import UIKit

final class AboutViewController: UIViewController {
    private let scroll = UIScrollView()
    private let column = UIStackView.vertical(spacing: 0)
    /// The head of the page: the plan the reader is on, said properly, and the
    /// way to another one.
    private let planBlock = UIStackView.vertical(spacing: 0)
    private let statusRow = UIStackView.vertical(spacing: 0)
    private let status = UILabel.label(font: Theme.ui(12), color: Theme.muted, lines: 0)
    private var profile: Profile?
    private var plans: [CatalogPlan] = PlanCatalogFallback.plans
    /// One request id per plan being restarted, so a second attempt after a
    /// failure is the same request rather than a second one.
    private var restartPlanID: String?
    private var restartRequestID: String?
    /// What the head of the page is already saying, so a reload that changes
    /// none of it changes nothing.
    private var renderedKey: String?
    private var loading = false
    /// Nothing came back and nothing was held: the page says so rather than
    /// waiting forever on a word that is not coming.
    private var unreachable = false

    override func viewDidLoad() {
        super.viewDidLoad()
        configure()
        reload()
    }

    /// A page whose one subject never arrived has nothing to say and no way to
    /// ask again, so coming back to the tab asks again.
    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        guard profile == nil, !loading else { return }
        reload()
    }

    private func configure() {
        view.backgroundColor = Theme.paper
        // The header is an overlay and hands its room over as safe area, so the
        // page has to take that room whether or not it has enough on it to
        // scroll — under the default behaviour a short page is not scrollable on
        // any axis, gets no inset at all, and starts under the header band.
        scroll.contentInsetAdjustmentBehavior = .always
        view.addSubview(scroll); scroll.pin(to: view)
        scroll.addSubview(column)
        column.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            column.topAnchor.constraint(equalTo: scroll.contentLayoutGuide.topAnchor, constant: 20),
            column.leadingAnchor.constraint(equalTo: scroll.frameLayoutGuide.leadingAnchor, constant: 22),
            column.trailingAnchor.constraint(equalTo: scroll.frameLayoutGuide.trailingAnchor, constant: -22),
            column.bottomAnchor.constraint(equalTo: scroll.contentLayoutGuide.bottomAnchor, constant: -56),
        ])
        // The tab in the header already says which page this is, so the page
        // does not say it again: it opens on the reader's own plan.
        column.addArrangedSubview(planBlock)
        // The gap belongs to the block above it, because a hidden row takes its
        // own spacing away with it.
        column.setCustomSpacing(36, after: planBlock)
        statusRow.isLayoutMarginsRelativeArrangement = true
        statusRow.layoutMargins = UIEdgeInsets(top: 0, left: 0, bottom: 30, right: 0)
        statusRow.addArrangedSubview(status)
        statusRow.isHidden = true
        column.addArrangedSubview(statusRow)
        let methodCaption = PlanCopy.caption("The method")
        column.addArrangedSubview(methodCaption)
        column.setCustomSpacing(12, after: methodCaption)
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
        column.setCustomSpacing(40, after: stepsStack)
        column.addArrangedSubview(UIStackView.vertical([
            UILabel.label("A small app for reading the Bible every day, on a plan that keeps your place.",
                          font: Theme.ui(13), color: Theme.muted, lines: 0),
            UILabel.label("Scripture text and audio credits match the web edition. On today’s reading, Aa sets the Bible version and type.",
                          font: Theme.ui(11), color: Theme.faint, lines: 0),
        ], spacing: 8))
        renderLead()
    }

    func reload() {
        loading = true
        Task { @MainActor in
            do {
                let profile = try await APIClient.shared.profile()
                self.profile = profile
                plans = profile.planStates.isEmpty ? PlanCatalogFallback.plans : profile.planStates
                unreachable = false
            } catch {
                plans = profile?.planStates ?? PlanCatalogFallback.plans
                unreachable = profile == nil
            }
            loading = false
            renderLead()
        }
    }

    /// The plan the page leads with: the one running — or, when a finite plan
    /// has just been finished and nothing has taken its place, the one that
    /// finished, which is what the reader is standing in front of.
    private var leadPlan: CatalogPlan? {
        guard profile != nil else { return nil }
        if let id = profile?.plan?.id, let plan = plans.first(where: { $0.id == id }) { return plan }
        if let running = plans.first(where: { $0.state == "active" }) { return running }
        if let finale = profile?.finale, let plan = plans.first(where: { $0.id == finale.id }) { return plan }
        return plans.first { $0.state == "finished" }
    }

    /// Your plan, in the order it would be said out loud: what it is called,
    /// where you are in it, what it asks of you, and the way to another.
    private func renderLead() {
        let lead = leadPlan
        let key = [lead?.id ?? "", lead.map(PlanCopy.lead) ?? "", profile?.plan?.id ?? "",
                   profile == nil ? (unreachable ? "away" : "waiting") : "here"].joined(separator: "|")
        guard renderedKey != key else { return }
        renderedKey = key
        planBlock.arrangedSubviews.forEach { $0.removeFromSuperview() }
        let caption = PlanCopy.caption("Your plan")
        planBlock.addArrangedSubview(caption)
        planBlock.setCustomSpacing(8, after: caption)
        guard profile != nil else {
            planBlock.addArrangedSubview(UILabel.label(
                unreachable ? "Your plan could not be loaded. Check your connection and come back to this page."
                            : "Finding your plan…",
                font: Theme.ui(15), color: Theme.faint, lines: 0))
            return
        }
        // The plan itself is the way into the whole of it — the name, the day,
        // and the sentence it describes itself with are one tappable block —
        // so the page keeps a single button, and that button is the one thing
        // the reader might actually want to do here.
        let block = PlanLeadBlock(plan: lead)
        if let lead {
            // A plan that has finished is the head of this page and is also the
            // one thing the reader is most likely to want again, so its own page
            // can start it: the button on it says "Start it again". A plan that
            // is running has nothing to be started, and gets no such button.
            let running = profile?.plan != nil
            block.addAction(UIAction { [weak self] _ in
                guard let self else { return }
                let sheet = running
                    ? PlanDetailViewController(plan: lead)
                    : PlanDetailViewController(plan: lead) { [weak self] plan in self?.commit(plan) }
                present(sheet, animated: false)
            }, for: .touchUpInside)
        }
        planBlock.addArrangedSubview(block)
        planBlock.setCustomSpacing(18, after: block)
        let change = ActionButton(profile?.plan == nil ? "Choose a plan" : "Change plan")
        change.addAction(UIAction { [weak self] _ in self?.openPlans() }, for: .touchUpInside)
        // The button is as wide as its words; the slack is left to the page. It
        // gives way before the page does, so a title wraps rather than running
        // off the margin at the largest type sizes.
        change.setContentHuggingPriority(.required, for: .horizontal)
        change.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        let row = UIStackView.horizontal([change, UIView()], spacing: 10)
        row.alignment = .center
        planBlock.addArrangedSubview(row)
    }

    /// The plans that are not the one you are on. The one you are on is already
    /// the whole top of this page, and it is not something you can switch to.
    private func openPlans() {
        let others = plans.filter { $0.id != profile?.plan?.id }
        guard !others.isEmpty else { return }
        setStatus(nil)
        present(PlanChangeSheet(plans: others) { [weak self] plan in self?.commit(plan) }, animated: false)
    }

    /// A plan finished is not switched to, it is begun again — and either way
    /// the plan being left freezes where it stands. The reader has already said
    /// so on a button that named which of the two it was; this is only the
    /// writing of it.
    private func commit(_ plan: CatalogPlan) {
        guard let profile, plan.id != profile.plan?.id else { return }
        setStatus("Changing to \(plan.name)…")
        Task { @MainActor in
            do {
                if plan.state == "finished" {
                    if restartPlanID != plan.id { restartRequestID = nil }
                    let requestID = restartRequestID ?? UUID().uuidString.lowercased()
                    restartPlanID = plan.id
                    restartRequestID = requestID
                    try await APIClient.shared.restartPlan(plan.id, revision: profile.planRevision, requestID: requestID)
                    restartPlanID = nil
                    restartRequestID = nil
                } else {
                    try await APIClient.shared.switchPlan(to: plan.id, current: profile.plan?.id, revision: profile.planRevision)
                }
                UINotificationFeedbackGenerator().notificationOccurred(.success)
                setStatus(nil)
                NotificationCenter.default.post(name: .profileChanged, object: nil)
                reload()
            } catch {
                setStatus(nil)
                showError(error)
                if case APIError.conflict = error { reload() }
            }
        }
    }

    private func setStatus(_ text: String?) {
        status.setText(text, animated: false)
        statusRow.isHidden = text == nil
    }
}

/// The head of About: the plan the reader is on, said in the order it would be
/// said out loud. The block is itself the way into the plan's own page, so the
/// page needs no second button to reach the whole of it.
private final class PlanLeadBlock: UIControl {
    init(plan: CatalogPlan?) {
        super.init(frame: .zero)
        let name = UILabel.label(plan?.name ?? "Not started yet", font: Theme.ui(26, weight: .semibold), lines: 0)
        let standing = UILabel.label(
            plan.map(PlanCopy.lead) ?? "Choose a plan and today’s chapters are ready the next time you open the app.",
            font: Theme.ui(13, tabular: true), color: Theme.muted, lines: 0)
        var head: UIView = name
        if plan != nil {
            let chevron = UIImageView(image: UIImage(systemName: "chevron.right", withConfiguration: RowAccessory.symbol))
            chevron.tintColor = Theme.faint
            chevron.contentMode = .center
            chevron.setContentHuggingPriority(.required, for: .horizontal)
            chevron.setContentCompressionResistancePriority(.required, for: .horizontal)
            let row = UIStackView.horizontal([name, chevron], spacing: 10)
            row.alignment = .center
            head = row
        }
        let column = UIStackView.vertical([head, standing], spacing: 0)
        column.setCustomSpacing(5, after: head)
        if let plan {
            column.setCustomSpacing(14, after: standing)
            column.addArrangedSubview(PlanCopy.prose(plan.blurb, size: 17, color: Theme.muted))
        }
        // The block is the control; what is drawn in it is not.
        column.isUserInteractionEnabled = false
        addSubview(column)
        column.pin(to: self)
        guard let plan else { return }
        isAccessibilityElement = true
        accessibilityLabel = "\(plan.name). \(PlanCopy.lead(plan)). \(plan.blurb)"
        accessibilityHint = "Opens everything about this plan"
        accessibilityTraits = .button
        addTarget(self, action: #selector(touchDown), for: [.touchDown, .touchDragEnter])
        addTarget(self, action: #selector(touchUp), for: [.touchUpInside, .touchCancel, .touchDragExit])
    }

    /// A block of text is not a row and not a button: it takes the press the way
    /// a link does, by going quiet under the finger.
    @objc private func touchDown() { alpha = 0.5 }
    @objc private func touchUp() { alpha = 1 }
    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }
}

/// One plan on the change sheet. Closed it is a name, where the reader stands in
/// it, and the sentence it describes itself with — enough to tell one plan from
/// another. Opened, in place, it says what it asks of you and carries the button
/// that takes it up, so a plan is changed from this list rather than from a
/// second sheet stacked over it. The whole of it stays one tap further on.
private final class PlanChoiceRow: UIView {
    let plan: CatalogPlan
    private(set) var isOpen = false
    private let head = UIControl()
    private let chevron = UIImageView(image: UIImage(systemName: "chevron.right", withConfiguration: RowAccessory.symbol))
    private let blurb: UILabel
    private let detail = UIStackView.vertical(spacing: 14)

    init(plan: CatalogPlan, toggle: @escaping (PlanChoiceRow) -> Void, details: @escaping () -> Void, take: @escaping () -> Void) {
        self.plan = plan
        blurb = PlanCopy.prose(plan.blurb, size: 15, color: Theme.muted)
        super.init(frame: .zero)
        blurb.numberOfLines = 3
        let name = UILabel.label(plan.name, font: Theme.ui(16, weight: .semibold), lines: 0)
        let note = PlanCopy.rowNote(plan)
        let noteLabel = UILabel.label(note, font: Theme.ui(11), color: Theme.faint, lines: 0)
        let names = UIStackView.vertical([name, noteLabel, blurb], spacing: 0)
        names.setCustomSpacing(2, after: name)
        names.setCustomSpacing(8, after: noteLabel)
        chevron.tintColor = Theme.faint
        chevron.contentMode = .center
        chevron.setContentHuggingPriority(.required, for: .horizontal)
        chevron.setContentCompressionResistancePriority(.required, for: .horizontal)
        let content = UIStackView.horizontal([names, chevron], spacing: 12)
        content.alignment = .center
        // The head is the control; what is drawn in it is not.
        content.isUserInteractionEnabled = false
        head.addSubview(content)
        content.pin(to: head, insets: UIEdgeInsets(top: 14, left: 0, bottom: 14, right: 0))
        head.heightAnchor.constraint(greaterThanOrEqualToConstant: 60).isActive = true

        // Where the reader already stands in this plan comes first: it is the
        // one thing on the row that is about them rather than about the plan.
        if let standing = PlanCopy.standing(plan) { detail.addArrangedSubview(StandingView(text: standing)) }
        // Only what the closed row has not already said: the line under the name
        // is the duration and the shape for a plan the reader has never met, and
        // stating them twice, eight points apart, is noise rather than detail.
        var facts: [(String, String)] = [("Reading", plan.dailyLoad), ("Duration", plan.duration), ("Shape", plan.shape)]
        if plan.tracks.count > 1 { facts.append(("Lists", "\(PlanCopy.number(plan.tracks.count)) side by side")) }
        let factStack = UIStackView.vertical(facts.filter { !note.contains($0.1) }.map(Self.fact), spacing: 5)
        detail.addArrangedSubview(factStack)
        // A taste of the method in the plan's own words — the first paragraph
        // that is not already on the row. The rest of it, the lists, the ending,
        // the attribution, is behind "Full details".
        if let taste = plan.method.first(where: { $0 != plan.dailyLoad && $0 != plan.blurb }) {
            detail.addArrangedSubview(PlanCopy.prose(taste, size: 15, color: Theme.muted))
        }
        let more = ActionButton("Full details", hollow: true)
        more.addAction(UIAction { _ in details() }, for: .touchUpInside)
        let start = ActionButton(PlanCopy.takeUpTitle(plan))
        start.addAction(UIAction { _ in take() }, for: .touchUpInside)
        let actions = UIStackView.horizontal([more, start], spacing: 10)
        actions.distribution = .fillEqually
        detail.addArrangedSubview(actions)
        detail.isLayoutMarginsRelativeArrangement = true
        detail.layoutMargins = UIEdgeInsets(top: 2, left: 0, bottom: 16, right: 0)
        detail.isHidden = true
        detail.alpha = 0

        let stack = UIStackView.vertical([head, detail], spacing: 0)
        addSubview(stack)
        stack.pin(to: self)

        head.addAction(UIAction { [weak self] _ in
            guard let self else { return }
            toggle(self)
        }, for: .touchUpInside)
        head.addTarget(self, action: #selector(touchDown), for: [.touchDown, .touchDragEnter])
        head.addTarget(self, action: #selector(touchUp), for: [.touchUpInside, .touchCancel, .touchDragExit])
        head.isAccessibilityElement = true
        head.accessibilityLabel = "\(plan.name). \(PlanCopy.rowNote(plan)). \(plan.blurb)"
        head.accessibilityTraits = .button
        syncAccessibility()
    }

    /// The one change the row makes. Everything in it moves together, inside
    /// whatever animation the sheet is running: the detail arrives, the blurb
    /// stops being clipped, the chevron turns down.
    func setOpen(_ open: Bool) {
        guard open != isOpen else { return }
        isOpen = open
        detail.isHidden = !open
        detail.alpha = open ? 1 : 0
        blurb.numberOfLines = open ? 0 : 3
        chevron.transform = open ? CGAffineTransform(rotationAngle: .pi / 2) : .identity
        syncAccessibility()
    }

    /// The whole row, in another view's coordinates, for scrolling an opened row
    /// back onto the screen.
    func box(in other: UIView) -> CGRect { convert(bounds, to: other) }

    private func syncAccessibility() {
        head.accessibilityHint = isOpen ? "Closes this plan" : "Shows what this plan asks of you"
        head.accessibilityValue = isOpen ? "Open" : nil
    }

    /// One fact about the plan: its name in the margin, its value beside it.
    private static func fact(_ fact: (name: String, value: String)) -> UIView {
        let (name, value) = fact
        let nameLabel = UILabel.label(name, font: Theme.ui(12), color: Theme.faint, lines: 1)
        nameLabel.setContentHuggingPriority(.required, for: .horizontal)
        nameLabel.setContentCompressionResistancePriority(.required, for: .horizontal)
        let width = nameLabel.widthAnchor.constraint(equalToConstant: UIFontMetrics.default.scaledValue(for: 72))
        width.priority = .defaultHigh
        width.isActive = true
        let valueLabel = UILabel.label(value, font: Theme.ui(12), lines: 0)
        let row = UIStackView.horizontal([nameLabel, valueLabel], spacing: 10)
        row.alignment = .firstBaseline
        row.isAccessibilityElement = true
        row.accessibilityLabel = name
        row.accessibilityValue = value
        return row
    }

    @objc private func touchDown() { head.backgroundColor = Theme.hair }
    @objc private func touchUp() { head.backgroundColor = .clear }
    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }
}

/// The other plans, each said in enough words to tell them apart, and each
/// opening in place into what it actually asks of the reader — including the
/// button that takes it up, which names what it will do. One sheet does the
/// whole change; the plan's own page is there for the curious, not for the
/// switch.
final class PlanChangeSheet: SheetViewController {
    private let choose: (CatalogPlan) -> Void
    private var rows: [PlanChoiceRow] = []
    private var committing = false

    init(plans: [CatalogPlan], choose: @escaping (CatalogPlan) -> Void) {
        self.choose = choose
        super.init(title: "Change plan")
        contentStack.spacing = 0
        let lede = UILabel.label(
            "Open a plan to read what it asks of you. Nothing is lost by leaving one: the plan you leave freezes on its own day and waits there for you.",
            font: Theme.ui(), color: Theme.muted, lines: 0)
        contentStack.addArrangedSubview(lede)
        contentStack.setCustomSpacing(18, after: lede)
        for (index, plan) in plans.enumerated() {
            if index == 0 { contentStack.addArrangedSubview(HairlineView()) }
            let row = PlanChoiceRow(plan: plan) { [weak self] row in
                self?.toggle(row)
            } details: { [weak self] in
                self?.open(plan)
            } take: { [weak self] in
                guard let self else { return }
                committing = true
                closeSheet { self.choose(plan) }
            }
            rows.append(row)
            contentStack.addArrangedSubview(row)
            contentStack.addArrangedSubview(HairlineView())
        }
        let done = ActionButton("Done")
        done.addTarget(self, action: #selector(close), for: .touchUpInside)
        footer.addArrangedSubview(done)
    }

    /// One plan is open at a time, and opening one is one move: the row grows,
    /// the sheet grows with it, and the row is brought back onto the screen.
    private func toggle(_ row: PlanChoiceRow) {
        let opening = !row.isOpen
        let changes = { [weak self] in
            guard let self else { return }
            for other in rows where other !== row { other.setOpen(false) }
            row.setOpen(opening)
            view.layoutIfNeeded()
            guard opening else { return }
            bodyScroll.scrollRectToVisible(row.box(in: bodyScroll), animated: false)
        }
        guard isViewLoaded, view.window != nil, Theme.motion else { changes(); return }
        Theme.sheetAnimator(0.34, changes).startAnimation()
        UIAccessibility.post(notification: .layoutChanged, argument: nil)
    }

    /// The plan's own page rises over this list rather than in place of it, so a
    /// reader who only wanted to read about it comes back to where they were.
    /// Nothing is switched from there: the button that switches is on the row.
    private func open(_ plan: CatalogPlan) {
        let detail = PlanDetailViewController(plan: plan)
        detail.afterClose = { [weak self] in
            guard let self, !committing else { return }
            setLightDim(false)
        }
        setLightDim(true)
        present(detail, animated: false)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }
}

/// A row that only states a fact: the same measure as `RowButton` with none of
/// the promises — no flash under the finger, no button trait, nothing to tap.
/// A value long enough to be a sentence rather than a figure is set under its
/// name, in the reading face, instead of being squeezed into the right margin.
private final class FactRow: UIView {
    init(name: String, value: String) {
        super.init(frame: .zero)
        let nameLabel = UILabel.label(name, font: Theme.ui())
        nameLabel.setContentHuggingPriority(.defaultLow, for: .horizontal)
        let stacked = value.count > 24
        let content: UIStackView
        if stacked {
            content = UIStackView.vertical([nameLabel, PlanCopy.prose(value, size: 16, color: Theme.muted)], spacing: 3)
        } else {
            let valueLabel = UILabel.label(value, font: Theme.ui(14), color: Theme.muted)
            valueLabel.textAlignment = .right
            valueLabel.setContentCompressionResistancePriority(.required, for: .horizontal)
            content = UIStackView.horizontal([nameLabel, valueLabel], spacing: 12)
            content.alignment = .center
        }
        addSubview(content)
        content.pin(to: self, insets: UIEdgeInsets(top: stacked ? 11 : 9, left: 16, bottom: stacked ? 12 : 9, right: 16))
        heightAnchor.constraint(greaterThanOrEqualToConstant: 54).isActive = true
        isAccessibilityElement = true
        accessibilityLabel = name
        accessibilityValue = value
    }
    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }
}

/// One of a plan's tracks — a Horner list, or the single schedule a finite plan
/// runs on. Numbered like the steps on the page above, so ten of them read as
/// one set rather than as ten separate facts.
private final class PlanTrackRow: UIView {
    init(index: Int?, name: String, summary: String, length: String) {
        super.init(frame: .zero)
        var views: [UIView] = []
        if let index {
            let number = UILabel.label(String(index), font: Theme.ui(11), color: Theme.faint, lines: 1)
            number.translatesAutoresizingMaskIntoConstraints = false
            number.widthAnchor.constraint(equalToConstant: 20).isActive = true
            number.setContentHuggingPriority(.required, for: .horizontal)
            views.append(number)
        }
        let names = UIStackView.vertical([
            UILabel.label(name, font: Theme.ui(14, weight: .semibold), lines: 2),
            UILabel.label(summary, font: Theme.ui(11), color: Theme.faint, lines: 3),
        ], spacing: 1)
        names.setContentHuggingPriority(.defaultLow, for: .horizontal)
        views.append(names)
        let lengthLabel = UILabel.label(length, font: Theme.ui(11, tabular: true), color: Theme.muted, lines: 1)
        lengthLabel.textAlignment = .right
        lengthLabel.setContentHuggingPriority(.required, for: .horizontal)
        lengthLabel.setContentCompressionResistancePriority(.required, for: .horizontal)
        views.append(lengthLabel)
        let row = UIStackView.horizontal(views, spacing: 10)
        row.alignment = .top
        addSubview(row)
        row.pin(to: self, insets: UIEdgeInsets(top: 11, left: 0, bottom: 11, right: 0))
        isAccessibilityElement = true
        accessibilityLabel = "\(name), \(summary)"
        accessibilityValue = length
    }
    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }
}

/// Where the reader stands in this plan, said once at the top in a tinted band
/// so the rest of the sheet can stay description rather than status.
private final class StandingView: UIView {
    init(text: String) {
        super.init(frame: .zero)
        backgroundColor = Theme.hair
        layer.cornerRadius = 10
        layer.cornerCurve = .continuous
        let label = UILabel.label(text, font: Theme.ui(12), color: Theme.ink, lines: 0)
        addSubview(label)
        label.pin(to: self, insets: UIEdgeInsets(top: 10, left: 12, bottom: 10, right: 12))
        isAccessibilityElement = true
        accessibilityLabel = text
    }
    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }
}

/// One thing the reader is allowed to do to this plan, ticked.
private final class AbilityRow: UIView {
    init(name: String, note: String) {
        super.init(frame: .zero)
        let tick = UIImageView(image: UIImage(systemName: "checkmark", withConfiguration: UIImage.SymbolConfiguration(pointSize: 10, weight: .semibold)))
        tick.tintColor = Theme.faint
        tick.contentMode = .center
        tick.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([tick.widthAnchor.constraint(equalToConstant: 16), tick.heightAnchor.constraint(equalToConstant: 20)])
        let copy = UIStackView.vertical([
            UILabel.label(name, font: Theme.ui(13, weight: .semibold), lines: 0),
            UILabel.label(note, font: Theme.ui(11), color: Theme.faint, lines: 0),
        ], spacing: 1)
        let row = UIStackView.horizontal([tick, copy], spacing: 8)
        row.alignment = .top
        addSubview(row)
        row.pin(to: self)
        isAccessibilityElement = true
        accessibilityLabel = "\(name). \(note)"
    }
    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }
}

/// The catalog's own words, assembled rather than written out here, so a plan
/// gained or changed on the server cannot leave this screen saying the wrong
/// thing about it.
enum PlanCopy {
    static func prose(_ text: String, size: CGFloat = 17, color: UIColor = Theme.ink) -> UILabel {
        let label = UILabel.label(lines: 0)
        let style = NSMutableParagraphStyle()
        style.lineSpacing = size * 0.28
        label.attributedText = NSAttributedString(string: text, attributes: [
            .font: serif(size), .foregroundColor: color, .paragraphStyle: style,
        ])
        return label
    }

    /// The reader's own reading face at the size this screen asks for. The
    /// reading's size and weight belong to the reading; a plan's description
    /// only borrows its voice.
    static func serif(_ size: CGFloat) -> UIFont {
        let saved = ReadingFont(rawValue: UserDefaults.standard.string(forKey: "readingFont") ?? "crimson-pro") ?? .crimsonPro
        let face = UIFont(name: saved.postScriptName, size: size)
            ?? UIFont(name: ReadingFont.crimsonPro.postScriptName, size: size)
            ?? .systemFont(ofSize: size)
        return UIFontMetrics(forTextStyle: .body).scaledFont(for: face)
    }

    static func caption(_ text: String) -> UILabel {
        let label = UILabel.label(text.uppercased(), font: Theme.ui(11), color: Theme.faint)
        label.letterSpacing(0.12)
        return label
    }

    /// A section: its caption, then whatever the caption is for.
    static func block(_ caption: String, _ views: [UIView], spacing: CGFloat = 10) -> UIStackView {
        let head = Self.caption(caption)
        let stack = UIStackView.vertical([head] + views, spacing: spacing)
        stack.setCustomSpacing(10, after: head)
        return stack
    }

    /// A rule above every row and one under the last: the page's own list.
    static func ruled(_ rows: [UIView]) -> UIStackView {
        let stack = UIStackView.vertical(spacing: 0)
        for (index, row) in rows.enumerated() {
            if index == 0 { stack.addArrangedSubview(HairlineView()) }
            stack.addArrangedSubview(row)
            stack.addArrangedSubview(HairlineView())
        }
        return stack
    }

    static func place(_ plan: CatalogPlan) -> String {
        let day = plan.day ?? 1
        guard let total = plan.totalDays else { return "day \(number(day))" }
        return "day \(number(day)) of \(number(total))"
    }

    /// The one line under a plan's name in the catalog.
    static func rowNote(_ plan: CatalogPlan) -> String {
        switch plan.state {
        case "active": "Active · \(place(plan))"
        case "paused": "Paused · \(place(plan))"
        case "finished": "Finished · starts again at day 1"
        default: "\(plan.duration) · \(plan.shape)"
        }
    }

    /// What taking a plan up would actually be, in its own words. Said the same
    /// on the row that switches and on the plan's own page.
    static func takeUpTitle(_ plan: CatalogPlan) -> String {
        switch plan.state {
        case "finished": "Start it again"
        case "paused": "Take it back up"
        default: "Start this plan"
        }
    }

    /// The line under your plan's name at the head of About: the day you are on
    /// first, because that is what the reader came to see, and then the shape of
    /// the thing they are on. A plan that is not running says its own state.
    static func lead(_ plan: CatalogPlan) -> String {
        guard plan.state == "active" else { return standing(plan) ?? "\(plan.duration) · \(plan.shape)" }
        return "\(sentence(place(plan))) · \(plan.shape)"
    }

    static func sentence(_ text: String) -> String {
        guard let first = text.first else { return text }
        return first.uppercased() + text.dropFirst()
    }

    /// Where the reader stands in a plan they have already met. Nothing at all
    /// for one they have never started: a fact with no content is not a fact.
    static func standing(_ plan: CatalogPlan) -> String? {
        switch plan.state {
        case "active": "You’re reading this — \(place(plan))"
        case "paused": "Paused at \(place(plan)) — it waits there until you come back"
        case "finished":
            dateLabel(plan.completedOn).map { "Finished \($0) — it starts again at day 1" }
                ?? "Finished — it starts again at day 1"
        default: nil
        }
    }

    static func number(_ value: Int) -> String {
        numbers.string(from: NSNumber(value: value)) ?? String(value)
    }

    static func dateLabel(_ date: String?) -> String? {
        guard let date, let value = isoDates.date(from: date) else { return nil }
        return longDates.string(from: value)
    }

    private static let numbers: NumberFormatter = {
        let formatter = NumberFormatter()
        formatter.numberStyle = .decimal
        return formatter
    }()

    private static let isoDates: DateFormatter = {
        let formatter = DateFormatter()
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(secondsFromGMT: 0)
        formatter.dateFormat = "yyyy-MM-dd"
        return formatter
    }()

    private static let longDates: DateFormatter = {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US")
        formatter.timeZone = TimeZone(secondsFromGMT: 0)
        formatter.dateFormat = "MMMM d, yyyy"
        return formatter
    }()
}

/// Everything the catalog knows about one plan: where the reader stands in it,
/// what it is, how it is built, who published it, and where their own guide can
/// be read. The web edition's plan detail, set on a sheet.
///
/// Given a `choose` action it is also where a plan is taken up: the decision is
/// made on the page that has the whole plan on it, and the button says what it
/// will do — start it, take it back up, or begin it again.
final class PlanDetailViewController: SheetViewController {
    private let plan: CatalogPlan
    private let choose: ((CatalogPlan) -> Void)?
    private let source: URL?

    init(plan: CatalogPlan, choose: ((CatalogPlan) -> Void)? = nil) {
        self.plan = plan
        self.choose = choose
        source = plan.source.flatMap { URL(string: $0) }
        super.init(title: plan.name)
        contentStack.spacing = 22

        if let standing = PlanCopy.standing(plan) {
            contentStack.addArrangedSubview(StandingView(text: standing))
        }
        contentStack.addArrangedSubview(PlanCopy.prose(plan.blurb, size: 18))

        let facts = GroupView()
        facts.addRow(FactRow(name: "Reading", value: plan.dailyLoad))
        facts.addRow(FactRow(name: "Duration", value: plan.duration))
        facts.addRow(FactRow(name: "Shape", value: plan.shape))
        if plan.tracks.count > 1 {
            facts.addRow(FactRow(name: "Lists", value: "\(PlanCopy.number(plan.tracks.count)) side by side"))
            let chapters = plan.tracks.reduce(0) { $0 + $1.length }
            facts.addRow(FactRow(name: "In all", value: "\(PlanCopy.number(chapters)) chapters"))
        }
        contentStack.addArrangedSubview(facts)

        if !plan.method.isEmpty {
            contentStack.addArrangedSubview(PlanCopy.block("How it works", plan.method.map {
                PlanCopy.prose($0, size: 16, color: Theme.muted)
            }, spacing: 12))
        }

        if plan.tracks.count > 1 {
            let rows = plan.tracks.enumerated().map { index, track in
                PlanTrackRow(index: index + 1, name: track.name, summary: track.summary,
                             length: "\(PlanCopy.number(track.length)) ch.")
            }
            let footnote = UILabel.label(
                "One chapter from each list a day. A list that runs out begins again on its own length, so today’s ten will not come back around together for years.",
                font: Theme.ui(11), color: Theme.faint, lines: 0)
            contentStack.addArrangedSubview(PlanCopy.block("The lists", [PlanCopy.ruled(rows), footnote]))
        } else if let track = plan.tracks.first, !track.summary.isEmpty {
            contentStack.addArrangedSubview(PlanCopy.block("The schedule", [
                PlanCopy.ruled([PlanTrackRow(index: nil, name: track.name, summary: track.summary,
                                             length: "\(PlanCopy.number(track.length)) days")]),
            ]))
        }

        if let total = plan.totalDays {
            contentStack.addArrangedSubview(PlanCopy.block("When it ends", [PlanCopy.prose(
                "Day \(PlanCopy.number(total)) is the last reading. After the completion note, daily delivery pauses until you choose another plan.",
                size: 16, color: Theme.muted)]))
        }

        if let controls = plan.controls {
            var abilities: [(String, String)] = []
            if controls.shiftDays { abilities.append(("Move your place", "Miss a day and you can set the plan back — nothing is lost.")) }
            if controls.startingPositions { abilities.append(("Set where each list starts", "Every list can begin at a chapter of your own choosing.")) }
            if controls.restart { abilities.append(("Start it again", "Once it is finished, day one is waiting whenever you want it.")) }
            if !abilities.isEmpty {
                contentStack.addArrangedSubview(PlanCopy.block("What you can change", abilities.map { AbilityRow(name: $0.0, note: $0.1) }, spacing: 14))
            }
        }

        if let attribution = plan.attribution {
            var credit: [UIView] = [
                UILabel.label(attribution, font: Theme.ui(15, weight: .semibold), lines: 0),
                UILabel.label("The schedule in this app follows their published plan. Any difference from it is noted above.",
                              font: Theme.ui(11), color: Theme.faint, lines: 0),
            ]
            if let source, let host = source.host()?.replacingOccurrences(of: "www.", with: "") {
                let group = GroupView()
                let row = RowButton(name: "Read the original guide", note: host, accessory: "arrow.up.right")
                row.addTarget(self, action: #selector(openSource), for: .touchUpInside)
                group.addRow(row)
                credit.append(group)
            }
            contentStack.addArrangedSubview(PlanCopy.block("Attribution", credit, spacing: 8))
        }

        contentStack.addArrangedSubview(UILabel.label(
            "Switching plans loses nothing: the plan you leave freezes on its own day and waits there for you.",
            font: Theme.ui(11), color: Theme.faint, lines: 0))

        let done = ActionButton("Done", hollow: choose != nil)
        done.addTarget(self, action: #selector(close), for: .touchUpInside)
        guard choose != nil else { footer.addArrangedSubview(done); return }
        let take = ActionButton(PlanCopy.takeUpTitle(plan))
        take.addTarget(self, action: #selector(takeUp), for: .touchUpInside)
        let pair = UIStackView.horizontal([done, take], spacing: 10)
        pair.distribution = .fillEqually
        footer.addArrangedSubview(pair)
    }

    @objc private func takeUp() {
        guard let choose else { return }
        closeSheet { choose(self.plan) }
    }

    @objc private func openSource() {
        guard let source else { return }
        let browser = SFSafariViewController(url: source)
        browser.preferredControlTintColor = Theme.ink
        present(browser, animated: Theme.motion)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }
}
