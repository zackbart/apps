import SafariServices
import UIKit

final class AboutViewController: UIViewController {
    private let scroll = UIScrollView()
    private let column = UIStackView.vertical(spacing: 0)
    private let planStack = UIStackView.vertical(spacing: 0)
    private let saveButton = ActionButton("Save active plan")
    private var profile: Profile?
    private var selectedPlanID: String?
    private var restartRequestID: String?
    /// What the catalog on screen is already saying, so a reload that changes
    /// none of it changes nothing.
    private var renderedPlansKey: String?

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

    /// The catalog is rebuilt whole for a change as small as which ring is
    /// filled, so the rebuild dissolves — and a reload that brings back the same
    /// five plans, which is most of them, is not allowed to flash at all.
    private func renderPlans(_ plans: [CatalogPlan]) {
        let key = plans.map { "\($0.id)·\(PlanCopy.rowNote($0))" }.joined(separator: "\n") + "\n\(selectedPlanID ?? "")"
        let changed = renderedPlansKey != nil && renderedPlansKey != key
        renderedPlansKey = key
        let build = {
            self.planStack.arrangedSubviews.forEach { $0.removeFromSuperview() }
            for (index, plan) in plans.enumerated() {
                let chosen = self.selectedPlanID == plan.id
                let row = PlanChoiceRow(name: plan.name, note: PlanCopy.rowNote(plan), selected: chosen)
                row.addAction(UIAction { [weak self] _ in
                    guard let self else { return }
                    if selectedPlanID != plan.id { UISelectionFeedbackGenerator().selectionChanged() }
                    selectedPlanID = plan.id
                    renderPlans(plans)
                    saveButton.isEnabled = plan.id != profile?.plan?.id
                }, for: .touchUpInside)
                row.info.addAction(UIAction { [weak self] _ in self?.present(PlanDetailViewController(plan: plan), animated: false) }, for: .touchUpInside)
                if index > 0 { self.planStack.addArrangedSubview(HairlineView()) }
                self.planStack.addArrangedSubview(row)
            }
        }
        guard changed, Theme.motion, view.window != nil else { build(); return }
        UIView.transition(with: planStack, duration: 0.2, options: [.transitionCrossDissolve, .allowUserInteraction]) {
            build()
            self.planStack.layoutIfNeeded()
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
        let labels = UIStackView.vertical([UILabel.label(name, font: Theme.ui(13, weight: .semibold), lines: 2), UILabel.label(note, font: Theme.ui(10), color: Theme.faint, lines: 2)], spacing: 1)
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
final class PlanDetailViewController: SheetViewController {
    private let source: URL?
    private var revealed = false

    init(plan: CatalogPlan) {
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

        let done = ActionButton("Done")
        done.addTarget(self, action: #selector(close), for: .touchUpInside)
        footer.addArrangedSubview(done)
    }

    /// The sections settle in behind the rising sheet, a beat apart, rather than
    /// arriving as one printed page. Nothing moves far and nothing waits long.
    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        guard !revealed else { return }
        revealed = true
        guard Theme.motion else { return }
        for (index, section) in contentStack.arrangedSubviews.enumerated() {
            section.alpha = 0
            section.transform = CGAffineTransform(translationX: 0, y: 10)
            UIView.animate(withDuration: 0.34, delay: 0.05 + min(0.18, Double(index) * 0.035),
                           options: [.curveEaseOut, .beginFromCurrentState]) {
                section.alpha = 1
                section.transform = .identity
            }
        }
    }

    @objc private func openSource() {
        guard let source else { return }
        let browser = SFSafariViewController(url: source)
        browser.preferredControlTintColor = Theme.ink
        present(browser, animated: Theme.motion)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }
}
