import UIKit

/// One half of the turner: a glyph cell that answers a tap at once and keeps
/// ticking while it is held down.
private final class TurnerArrow: UIControl {
    /// Reports a tick. The flag is true when it came from a hold rather than
    /// from a fresh tap, so the folio can swap plainly instead of animating
    /// eight times a second.
    var onTick: ((Bool) -> Void)?

    /// A bound arrow reads and speaks as disabled but still takes the touch,
    /// so the tap can answer with a haptic rather than with nothing at all.
    var atBound = false {
        didSet {
            guard atBound != oldValue else { return }
            endHold()
            restyle()
        }
    }

    private let glyph = UILabel.label(font: Theme.ui(19), lines: 1)
    private var repeater: Timer?
    private var pressedAt = Date.distantPast
    private var quickened = false

    init(_ mark: String, label: String) {
        super.init(frame: .zero)
        glyph.text = mark
        glyph.textAlignment = .center
        glyph.isUserInteractionEnabled = false
        addSubview(glyph)
        glyph.pin(to: self)
        layer.cornerRadius = 12
        layer.cornerCurve = .continuous
        isAccessibilityElement = true
        accessibilityLabel = label
        widthAnchor.constraint(equalToConstant: 58).isActive = true
        addTarget(self, action: #selector(down), for: .touchDown)
        addTarget(self, action: #selector(up), for: [.touchUpInside, .touchUpOutside, .touchCancel, .touchDragExit])
        restyle()
    }

    @objc private func down() {
        // The fill answers the touch that landed; the hold answers the tick
        // that followed it, which may have been the one that hit the bound.
        if !atBound { backgroundColor = Theme.hair }
        onTick?(false)
        guard !atBound else { return }
        pressedAt = Date()
        quickened = false
        schedule(after: 0.5, repeats: false) { [weak self] in self?.beginRepeating(every: 0.125) }
    }

    @objc private func up() {
        backgroundColor = .clear
        endHold()
    }

    private func beginRepeating(every interval: TimeInterval) {
        schedule(after: interval, repeats: true) { [weak self] in
            guard let self else { return }
            guard !atBound else { endHold(); return }
            onTick?(true)
            // A long hold is a long way to travel. Quicken once, modestly.
            guard !quickened, Date().timeIntervalSince(pressedAt) > 2 else { return }
            quickened = true
            beginRepeating(every: 0.07)
        }
    }

    /// Common mode: the sheet's own scroll view puts the run loop in tracking
    /// while the finger is down, which would stall a plain scheduled timer.
    private func schedule(after interval: TimeInterval, repeats: Bool, _ fire: @escaping () -> Void) {
        repeater?.invalidate()
        let timer = Timer(timeInterval: interval, repeats: repeats) { _ in fire() }
        RunLoop.main.add(timer, forMode: .common)
        repeater = timer
    }

    private func endHold() {
        repeater?.invalidate()
        repeater = nil
    }

    private func restyle() {
        let paint = { self.glyph.textColor = self.atBound ? Theme.hair : Theme.ink }
        accessibilityTraits = atBound ? [.button, .notEnabled] : .button
        // An arrow reaching the end of what it can do goes faint rather than
        // switching off between two frames.
        guard Theme.motion, window != nil else { paint(); return }
        UIView.transition(with: glyph, duration: 0.18, options: [.transitionCrossDissolve, .allowUserInteraction], animations: paint)
    }

    override func willMove(toWindow window: UIWindow?) {
        super.willMove(toWindow: window)
        if window == nil { endHold() }
    }

    deinit { repeater?.invalidate() }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }
}

/// The day turner. The arrows only stage a change — nothing moves until it is
/// saved — so the middle of the sheet has to say plainly where the change
/// lands, and the edges have to say plainly where it cannot go.
final class PlaceViewController: SheetViewController {
    private struct Limits {
        let back: Int, forward: Int
        let backIsCap: Bool, forwardIsCap: Bool
        let allowed: Bool
    }

    /// No single change moves the plan further than ten years.
    private static let cap = 3650

    private let payload: ReadingsPayload
    private let onSave: (ReadingsPayload) -> Void

    private let shiftLabel = UILabel.label("Today", font: Theme.ui(17, weight: .semibold))
    private let contextLabel = UILabel.label(font: Theme.ui(11), color: Theme.faint)
    private let boundaryLabel = UILabel.label(font: Theme.ui(12), color: Theme.faint)
    private let folio = UIStackView.vertical(spacing: 2)
    private let back = TurnerArrow("←", label: "Move one day back")
    private let forward = TurnerArrow("→", label: "Move one day forward")
    private let saveButton = ActionButton("No change")
    private let cancelButton = UIButton(type: .system)

    private let tickHaptic = UISelectionFeedbackGenerator()
    private let boundHaptic = UIImpactFeedbackGenerator(style: .rigid)
    private var leaving: UIViewPropertyAnimator?
    private var entering: UIViewPropertyAnimator?

    private var shift = 0
    private var saving = false

    init(payload: ReadingsPayload, onSave: @escaping (ReadingsPayload) -> Void) {
        self.payload = payload; self.onSave = onSave
        super.init(title: "Adjust your place")
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        let planName = UILabel.label(payload.plan?.name ?? "No active reading plan", font: Theme.ui(18, weight: .semibold))
        let copy = UILabel.label("Missed a day, or read ahead? Stage the change here. Tomorrow continues from the place you save.", font: Theme.ui(), color: Theme.muted)
        let turnerView = turner()
        contentStack.addArrangedSubview(planName)
        contentStack.addArrangedSubview(copy)
        contentStack.addArrangedSubview(turnerView)
        contentStack.addArrangedSubview(boundaryLabel)
        contentStack.setCustomSpacing(8, after: planName)
        contentStack.setCustomSpacing(24, after: copy)
        contentStack.setCustomSpacing(10, after: turnerView)

        boundaryLabel.textAlignment = .center
        // A fixed floor under the boundary line, so a limit appearing under the
        // turner never shoves the sheet around.
        boundaryLabel.heightAnchor.constraint(greaterThanOrEqualToConstant: 18).isActive = true

        saveButton.addTarget(self, action: #selector(save), for: .touchUpInside)
        cancelButton.setTitle("Cancel", for: .normal)
        cancelButton.setTitleColor(Theme.muted, for: .normal)
        cancelButton.setTitleColor(Theme.faint, for: .disabled)
        cancelButton.titleLabel?.font = Theme.ui(15)
        cancelButton.titleLabel?.adjustsFontForContentSizeCategory = true
        cancelButton.heightAnchor.constraint(equalToConstant: 36).isActive = true
        cancelButton.addTarget(self, action: #selector(close), for: .touchUpInside)
        footer.addArrangedSubview(saveButton)
        footer.addArrangedSubview(cancelButton)

        render()
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        tickHaptic.prepare()
        boundHaptic.prepare()
    }

    /// A book's folio: two hairline rules with a page number between them, and
    /// a way to either side.
    private func turner() -> UIView {
        shiftLabel.textAlignment = .center
        contextLabel.textAlignment = .center
        folio.alignment = .center
        folio.addArrangedSubview(shiftLabel)
        folio.addArrangedSubview(contextLabel)
        folio.isAccessibilityElement = true
        back.onTick = { [weak self] repeated in self?.tick(-1, repeated: repeated) }
        forward.onTick = { [weak self] repeated in self?.tick(1, repeated: repeated) }

        let cells = UIView()
        for cell in [back, folio, forward] as [UIView] {
            cells.addSubview(cell)
            cell.translatesAutoresizingMaskIntoConstraints = false
        }
        // 76 unless the type is bigger than that, which the folio insets carry.
        let restHeight = cells.heightAnchor.constraint(equalToConstant: 76)
        restHeight.priority = .defaultHigh
        NSLayoutConstraint.activate([
            cells.heightAnchor.constraint(greaterThanOrEqualToConstant: 76), restHeight,
            back.leadingAnchor.constraint(equalTo: cells.leadingAnchor),
            back.topAnchor.constraint(equalTo: cells.topAnchor),
            back.bottomAnchor.constraint(equalTo: cells.bottomAnchor),
            forward.trailingAnchor.constraint(equalTo: cells.trailingAnchor),
            forward.topAnchor.constraint(equalTo: cells.topAnchor),
            forward.bottomAnchor.constraint(equalTo: cells.bottomAnchor),
            folio.centerXAnchor.constraint(equalTo: cells.centerXAnchor),
            folio.centerYAnchor.constraint(equalTo: cells.centerYAnchor),
            folio.leadingAnchor.constraint(greaterThanOrEqualTo: back.trailingAnchor, constant: 6),
            folio.trailingAnchor.constraint(lessThanOrEqualTo: forward.leadingAnchor, constant: -6),
            folio.topAnchor.constraint(greaterThanOrEqualTo: cells.topAnchor, constant: 8),
            folio.bottomAnchor.constraint(lessThanOrEqualTo: cells.bottomAnchor, constant: -8),
        ])
        return UIStackView.vertical([HairlineView(), cells, HairlineView()])
    }

    // MARK: The staged day

    private var limits: Limits {
        guard let plan = payload.plan else { return Limits(back: 0, forward: 0, backIsCap: false, forwardIsCap: false, allowed: false) }
        let availableBack = max(0, payload.rewindAvailable)
        // A finite plan ends on its last day. A cycling plan does not end, so
        // only the ten-year cap holds it.
        let ending = plan.kind == "finite" ? plan.totalDays : nil
        let availableForward = ending.map { max(0, $0 - plan.day) } ?? Self.cap
        return Limits(
            back: min(availableBack, Self.cap), forward: min(availableForward, Self.cap),
            backIsCap: availableBack > Self.cap,
            forwardIsCap: plan.kind == "repeat" || availableForward > Self.cap,
            allowed: plan.controls?.shiftDays ?? true)
    }

    private func tick(_ delta: Int, repeated: Bool) {
        let limits = self.limits
        let next = max(-limits.back, min(limits.forward, shift + delta))
        guard limits.allowed, !saving, next != shift else {
            boundHaptic.impactOccurred()
            boundHaptic.prepare()
            return
        }
        shift = next
        tickHaptic.selectionChanged()
        tickHaptic.prepare()
        render(direction: delta, animated: !repeated)
        if !repeated, UIAccessibility.isVoiceOverRunning {
            UIAccessibility.post(notification: .announcement, argument: folio.accessibilityLabel)
        }
    }

    private func render(direction: Int = 0, animated: Bool = false) {
        let limits = self.limits
        let amount = abs(shift)
        let way = shift < 0 ? "back" : "ahead"
        let amountLabel = "\(amount.formatted()) \(amount == 1 ? "day" : "days") \(way)"

        back.atBound = saving || !limits.allowed || shift <= -limits.back
        forward.atBound = saving || !limits.allowed || shift >= limits.forward
        saveButton.isEnabled = !saving && limits.allowed && shift != 0
        cancelButton.isEnabled = !saving

        let boundary = boundaryText(limits)
        let title = saving ? "Saving…" : (shift == 0 ? "No change" : "Save \(amountLabel)")
        let resized = boundary != boundaryLabel.text || title != saveButton.configuration?.title
        boundaryLabel.setText(boundary, animated: animated)
        saveButton.setConfiguredTitle(title, animated: animated)
        showFolio(shift == 0 ? "Today" : amountLabel, context: contextText(), direction: direction, animated: animated)
        if resized { updateSheetHeight(animated: animated) }
    }

    /// Where the change lands, recomputed on every tick. This is the whole
    /// point of staging: the day you would be on, before you commit to it.
    private func contextText() -> String {
        guard let plan = payload.plan else { return "Choose a plan in About" }
        let day = plan.day + shift
        guard plan.kind == "finite", let total = plan.totalDays else { return "Day \(day.formatted()) · cycling" }
        return "Day \(day.formatted()) of \(total.formatted())"
    }

    private func boundaryText(_ limits: Limits) -> String {
        guard let plan = payload.plan else { return "Choose an active plan in About before changing the day." }
        guard limits.allowed else { return "This plan does not allow its day to be changed." }
        if shift <= -limits.back {
            if limits.backIsCap { return Self.capLine }
            if limits.back == 0, plan.day == 1 { return "Day 1 is the beginning of this plan." }
            return "This is your starting point."
        }
        if shift >= limits.forward {
            if !limits.forwardIsCap, plan.kind == "finite", let total = plan.totalDays { return "Day \(total.formatted()) is the last day." }
            return Self.capLine
        }
        return ""
    }

    private static var capLine: String { "You can move up to \(cap.formatted()) days at a time." }

    /// The page turns the way the finger sent it: the old folio leaves on the
    /// travel side, the new one arrives from the other.
    private func showFolio(_ text: String, context: String, direction: Int, animated: Bool) {
        // A tick that arrives mid-turn is a reader in a hurry. Land the change
        // at once rather than queueing a second turn behind the first.
        let flying = leaving?.state == .active || entering?.state == .active
        if leaving?.state == .active { leaving?.stopAnimation(true) }
        if entering?.state == .active { entering?.stopAnimation(true) }
        leaving = nil
        entering = nil
        // The spoken folio does not wait on the turn.
        folio.accessibilityLabel = "\(text), \(context)"
        guard animated, Theme.motion, !flying, direction != 0 else {
            folio.alpha = 1
            folio.transform = .identity
            setFolio(text, context)
            return
        }
        let travel: CGFloat = direction > 0 ? 8 : -8
        let leave = UIViewPropertyAnimator(duration: 0.12, curve: .easeIn) { [weak self] in
            self?.folio.alpha = 0
            self?.folio.transform = CGAffineTransform(translationX: travel, y: 0)
        }
        leave.addCompletion { [weak self] _ in
            guard let self else { return }
            setFolio(text, context)
            folio.transform = CGAffineTransform(translationX: -travel, y: 0)
            let enter = Theme.sheetAnimator(0.18) { [weak self] in
                self?.folio.alpha = 1
                self?.folio.transform = .identity
            }
            entering = enter
            enter.startAnimation()
        }
        leaving = leave
        leave.startAnimation()
    }

    private func setFolio(_ text: String, _ context: String) {
        shiftLabel.text = text
        contextLabel.text = context
    }

    // MARK: Saving

    @objc private func save() {
        guard let plan = payload.plan, shift != 0, !saving, limits.allowed else { return }
        let days = shift
        saving = true
        render(animated: true)
        Task { @MainActor in
            do {
                let result = try await APIClient.shared.adjustProgress(days: days, planID: plan.id, revision: self.payload.planRevision)
                self.onSave(result)
                self.close()
            } catch {
                // A conflict means the plan moved somewhere else. Take the
                // server's word for today and get out of the way.
                if case APIError.conflict = error, let refreshed = try? await APIClient.shared.readings() {
                    self.onSave(refreshed)
                    self.close()
                    return
                }
                self.saving = false
                self.render(animated: true)
                self.showError(error)
            }
        }
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }
}
