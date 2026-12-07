import UIKit

/// A stack that tells the sheet when its contents changed, so the sheet can
/// grow or shrink to fit on the one curve.
final class SheetContentStack: UIStackView {
    var onContentChange: (() -> Void)?

    convenience init(spacing: CGFloat) {
        self.init(frame: .zero)
        axis = .vertical
        self.spacing = spacing
    }

    override func didAddSubview(_ subview: UIView) { super.didAddSubview(subview); onContentChange?() }
    override func willRemoveSubview(_ subview: UIView) { super.willRemoveSubview(subview); onContentChange?() }
}

class SheetViewController: UIViewController, UIGestureRecognizerDelegate {
    let sheet = UIView()
    let contentStack = SheetContentStack(spacing: 18)
    let titleLabel = UILabel.label(font: Theme.ui(22, weight: .semibold), lines: 0)
    /// The room above the title, for a sheet with more than one page in it to
    /// put its way back. Empty it takes no room at all, which is what every
    /// one-page sheet leaves it as.
    let headAccessory = UIStackView.horizontal(spacing: 0)
    let bodyScroll = UIScrollView()
    let footer = SheetContentStack(spacing: 2)

    /// Work that has to wait for this sheet to be gone — a second sheet in a
    /// chain, which cannot rise while the first one is still presented. Set it
    /// from inside a row action; `close()` runs it after the dismissal.
    var afterClose: (() -> Void)?

    /// A sheet is as tall as what is in it, and no taller than this.
    var maxHeightRatio: CGFloat { didSet { applyHeightMode() } }
    /// Opt-in for a stepped sheet: one height for the whole conversation.
    var fixedHeightRatio: CGFloat? { didSet { applyHeightMode() } }

    private let scrim = UIControl()
    private let handle = UIView()
    private let footRule = HairlineView()
    private var capHeight: NSLayoutConstraint?
    private var fixedHeight: NSLayoutConstraint?
    private var lightDim = false
    private var settle: UIViewPropertyAnimator?
    private var dragging = false
    private var closing = false
    private var heightUpdateScheduled = false

    init(title: String, heightRatio: CGFloat? = nil) {
        maxHeightRatio = heightRatio ?? 0.88
        super.init(nibName: nil, bundle: nil)
        titleLabel.text = title
        modalPresentationStyle = .overFullScreen
        modalTransitionStyle = .crossDissolve
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .clear
        view.keyboardLayoutGuide.usesBottomSafeArea = false

        scrim.backgroundColor = Theme.scrim
        scrim.isAccessibilityElement = true
        scrim.accessibilityLabel = "Close"
        scrim.accessibilityTraits = .button
        // On the lift, not the press: a finger that lands on the scrim and slides
        // onto the sheet has not asked for anything to close.
        scrim.addTarget(self, action: #selector(close), for: .touchUpInside)
        view.addSubview(scrim)
        scrim.pin(to: view)

        sheet.backgroundColor = Theme.paper
        sheet.layer.cornerRadius = 12
        sheet.layer.cornerCurve = .continuous
        sheet.layer.maskedCorners = [.layerMinXMinYCorner, .layerMaxXMinYCorner]
        sheet.layer.shadowColor = UIColor.black.cgColor
        sheet.layer.shadowOpacity = 0.16
        sheet.layer.shadowRadius = 30
        sheet.layer.shadowOffset = CGSize(width: 0, height: -10)
        sheet.accessibilityViewIsModal = true
        view.addSubview(sheet)
        sheet.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            sheet.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            sheet.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            // The keyboard guide, so a footer rides above the keyboard rather
            // than under it. Without the bottom safe area the guide sits on the
            // screen edge while the keyboard is away, which is where a sheet ends.
            sheet.bottomAnchor.constraint(equalTo: view.keyboardLayoutGuide.topAnchor),
            sheet.topAnchor.constraint(greaterThanOrEqualTo: view.safeAreaLayoutGuide.topAnchor, constant: 24),
        ])

        handle.backgroundColor = Theme.rule
        handle.layer.cornerRadius = 2.5
        handle.translatesAutoresizingMaskIntoConstraints = false
        sheet.addSubview(handle)
        NSLayoutConstraint.activate([
            handle.topAnchor.constraint(equalTo: sheet.topAnchor, constant: 8),
            handle.centerXAnchor.constraint(equalTo: sheet.centerXAnchor),
            handle.widthAnchor.constraint(equalToConstant: 36), handle.heightAnchor.constraint(equalToConstant: 5),
        ])

        let head = UIStackView.vertical([headAccessory, titleLabel])
        head.isLayoutMarginsRelativeArrangement = true
        head.layoutMargins = UIEdgeInsets(top: 20, left: 20, bottom: 14, right: 20)
        let shell = UIStackView.vertical([head, bodyScroll, footRule, footer])
        sheet.addSubview(shell)
        shell.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            shell.topAnchor.constraint(equalTo: handle.bottomAnchor, constant: 4),
            shell.leadingAnchor.constraint(equalTo: sheet.leadingAnchor), shell.trailingAnchor.constraint(equalTo: sheet.trailingAnchor),
            shell.bottomAnchor.constraint(equalTo: sheet.safeAreaLayoutGuide.bottomAnchor),
        ])

        bodyScroll.alwaysBounceVertical = false
        bodyScroll.keyboardDismissMode = .interactive
        bodyScroll.addSubview(contentStack)
        contentStack.translatesAutoresizingMaskIntoConstraints = false
        let bodyHeight = bodyScroll.heightAnchor.constraint(equalTo: bodyScroll.contentLayoutGuide.heightAnchor)
        // Under the lowest hugging in the shell (a button's 250), so a fixed-height
        // sheet spends its slack on the well rather than stretching the footer.
        bodyHeight.priority = UILayoutPriority(240)
        NSLayoutConstraint.activate([
            contentStack.topAnchor.constraint(equalTo: bodyScroll.contentLayoutGuide.topAnchor),
            contentStack.leadingAnchor.constraint(equalTo: bodyScroll.frameLayoutGuide.leadingAnchor, constant: 20),
            contentStack.trailingAnchor.constraint(equalTo: bodyScroll.frameLayoutGuide.trailingAnchor, constant: -20),
            contentStack.bottomAnchor.constraint(equalTo: bodyScroll.contentLayoutGuide.bottomAnchor, constant: -20),
            bodyHeight,
        ])
        footer.isLayoutMarginsRelativeArrangement = true
        footer.layoutMargins = UIEdgeInsets(top: 14, left: 20, bottom: 12, right: 20)
        applyHeightMode()
        syncFooter()

        contentStack.onContentChange = { [weak self] in self?.scheduleHeightUpdate() }
        footer.onContentChange = { [weak self] in self?.scheduleHeightUpdate() }

        let pan = UIPanGestureRecognizer(target: self, action: #selector(pan(_:)))
        pan.delegate = self
        sheet.addGestureRecognizer(pan)

        // The sheet's foot rides the keyboard guide, so a keyboard coming up
        // lifts the whole sheet clear of it. These are for the rest of it: the
        // sheet re-measures on the keyboard's own curve rather than a frame
        // later, and what is being typed in is brought back into the well.
        NotificationCenter.default.addObserver(self, selector: #selector(keyboardChanged(_:)), name: UIResponder.keyboardWillShowNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(keyboardChanged(_:)), name: UIResponder.keyboardWillHideNotification, object: nil)
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        syncFooter()
        view.layoutIfNeeded()
        let drop = sheet.bounds.height > 0 ? sheet.bounds.height : view.bounds.height
        sheet.transform = CGAffineTransform(translationX: 0, y: drop)
        scrim.alpha = 0
        guard Theme.motion else { sheet.transform = .identity; scrim.alpha = dim; return }
        let rise = Theme.sheetAnimator(0.5) { self.sheet.transform = .identity }
        rise.isInterruptible = true
        settle = rise
        rise.startAnimation()
        Theme.sheetAnimator(0.4) { self.scrim.alpha = self.dim }.startAnimation()
    }

    /// The control-target entry point. Kept as the only `close` so the several
    /// `#selector(close)` call sites stay unambiguous.
    @objc func close() { closeSheet() }

    /// The completion runs once the sheet is off the screen and dismissed, which
    /// is what a caller with a second sheet to raise has to wait for.
    func closeSheet(completion: (() -> Void)? = nil) {
        guard !closing else { return }
        closing = true
        stopSettling()
        view.isUserInteractionEnabled = false
        let done = { [afterClose] in completion?(); afterClose?() }
        guard Theme.motion else { dismiss(animated: false, completion: done); return }
        let exit = Theme.sheetAnimator(0.34) {
            self.sheet.transform = CGAffineTransform(translationX: 0, y: max(self.sheet.bounds.height, 1))
        }
        exit.addCompletion { _ in self.dismiss(animated: false, completion: done) }
        Theme.sheetAnimator(0.3) { self.scrim.alpha = 0 }.startAnimation()
        exit.startAnimation()
    }

    func setLightDim(_ enabled: Bool) {
        lightDim = enabled
        guard isViewLoaded, view.window != nil, !dragging else { return }
        guard Theme.motion else { scrim.alpha = dim; return }
        Theme.sheetAnimator(0.3) { self.scrim.alpha = self.dim }.startAnimation()
    }

    /// Re-measures the sheet against its contents. Called for you when the
    /// content or footer stack changes; call it after any other change that
    /// makes the sheet a different height.
    func updateSheetHeight(animated: Bool = true) {
        syncFooter()
        guard isViewLoaded, view.window != nil, animated, Theme.motion else { view.layoutIfNeeded(); return }
        Theme.sheetAnimator(0.34) { self.view.layoutIfNeeded() }.startAnimation()
    }

    // MARK: The keyboard

    /// The guide moves the sheet's foot; the layout that follows it is run here
    /// on the keyboard's own duration and curve, so the sheet and the keyboard
    /// travel together instead of one chasing the other.
    @objc private func keyboardChanged(_ note: Notification) {
        guard isViewLoaded, view.window != nil else { return }
        let duration = note.userInfo?[UIResponder.keyboardAnimationDurationUserInfoKey] as? TimeInterval ?? 0.25
        let curve = UInt(note.userInfo?[UIResponder.keyboardAnimationCurveUserInfoKey] as? Int ?? 7)
        UIView.animate(
            withDuration: Theme.motion ? duration : 0, delay: 0,
            options: [UIView.AnimationOptions(rawValue: curve << 16), .beginFromCurrentState]
        ) {
            self.view.layoutIfNeeded()
        } completion: { _ in
            self.revealEditing()
        }
    }

    /// What is being typed in, brought back into the well. The sheet ends at the
    /// keyboard's top edge, so there is only work here where a step is taller
    /// than the room the keyboard leaves it and the field scrolled out of sight.
    private func revealEditing() {
        guard isViewLoaded, view.window != nil, let editing = firstResponder(in: bodyScroll) else { return }
        let box = editing.convert(editing.bounds, to: bodyScroll).insetBy(dx: 0, dy: -12)
        let well = CGRect(origin: bodyScroll.contentOffset, size: bodyScroll.bounds.size)
        guard !well.contains(box) else { return }
        bodyScroll.scrollRectToVisible(box, animated: Theme.motion)
    }

    private func firstResponder(in view: UIView) -> UIView? {
        if view.isFirstResponder { return view }
        for subview in view.subviews {
            if let found = firstResponder(in: subview) { return found }
        }
        return nil
    }

    private var dim: CGFloat { lightDim ? Theme.liftedDim : 1 }

    private func syncFooter() {
        let empty = footer.arrangedSubviews.allSatisfy { $0.isHidden }
        footer.isHidden = empty
        footRule.isHidden = empty
    }

    private func scheduleHeightUpdate() {
        guard isViewLoaded, view.window != nil, !heightUpdateScheduled else { return }
        heightUpdateScheduled = true
        DispatchQueue.main.async { [weak self] in
            self?.heightUpdateScheduled = false
            self?.updateSheetHeight()
        }
    }

    private func applyHeightMode() {
        guard isViewLoaded else { return }
        capHeight?.isActive = false
        let cap = sheet.heightAnchor.constraint(lessThanOrEqualTo: view.heightAnchor, multiplier: maxHeightRatio)
        cap.isActive = true
        capHeight = cap
        fixedHeight?.isActive = false
        fixedHeight = nil
        if let ratio = fixedHeightRatio {
            let fixed = sheet.heightAnchor.constraint(equalTo: view.heightAnchor, multiplier: ratio)
            fixed.priority = .required - 1
            fixed.isActive = true
            fixedHeight = fixed
        }
    }

    // MARK: Drag to dismiss

    private var atTop: Bool { bodyScroll.contentOffset.y <= -bodyScroll.adjustedContentInset.top + 0.5 }

    /// A running rise or settle hands the sheet over to the finger mid-flight.
    private func stopSettling() {
        if let settle, settle.state == .active { settle.stopAnimation(true) }
        settle = nil
    }

    @objc private func pan(_ gesture: UIPanGestureRecognizer) {
        let translation = gesture.translation(in: view).y
        let velocity = gesture.velocity(in: view).y
        switch gesture.state {
        case .began:
            stopSettling()
            dragging = false
        case .changed:
            guard dragging else {
                // 4pt of dead zone, and only from the top of the well downward:
                // anything else belongs to the scroll.
                guard translation > 4, atTop else { return }
                dragging = true
                bodyScroll.isScrollEnabled = false
                gesture.setTranslation(.zero, in: view)
                return
            }
            offset(translation > 0 ? translation : translation / 4)
        case .ended, .cancelled, .failed:
            bodyScroll.isScrollEnabled = true
            guard dragging else { return }
            dragging = false
            let travelled = max(0, translation > 0 ? translation : translation / 4)
            if gesture.state == .ended, travelled > 88 || velocity > 550 { close(); return }
            settleBack(from: travelled, velocity: velocity)
        default: break
        }
    }

    private func offset(_ y: CGFloat) {
        sheet.transform = CGAffineTransform(translationX: 0, y: y)
        scrim.alpha = dim * max(0, 1 - max(0, y) / max(1, sheet.bounds.height))
    }

    private func settleBack(from travelled: CGFloat, velocity: CGFloat) {
        guard Theme.motion else { offset(0); return }
        let seeded = travelled > 0 ? max(-30, min(30, -velocity / travelled)) : 0
        let spring = UISpringTimingParameters(dampingRatio: 1, initialVelocity: CGVector(dx: 0, dy: seeded))
        let animator = UIViewPropertyAnimator(duration: 0.42, timingParameters: spring)
        animator.isInterruptible = true
        animator.addAnimations { self.offset(0) }
        animator.startAnimation()
        settle = animator
    }

    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool { true }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }
}

final class ChoiceSheetViewController: SheetViewController {
    private weak var selectedRow: UIView?
    /// Picking from a list is a pick, the same as moving a segmented control or
    /// turning a chapter: it gets the same tick under the finger.
    private let selection = UISelectionFeedbackGenerator()

    init(title: String, choices: [(String, String)], selected: String?, action: @escaping (String) -> Void) {
        super.init(title: title)
        contentStack.spacing = 0
        for (index, choice) in choices.enumerated() {
            if index > 0 { contentStack.addArrangedSubview(HairlineView()) }
            let chosen = choice.0 == selected
            let row = RowButton(name: choice.1, accessory: chosen ? "checkmark" : nil)
            row.accessibilityTraits = chosen ? [.button, .selected] : .button
            row.addAction(UIAction { [weak self] _ in
                self?.selection.selectionChanged()
                action(choice.0)
                self?.close()
            }, for: .touchUpInside)
            contentStack.addArrangedSubview(row)
            if chosen { selectedRow = row }
        }
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        selection.prepare()
        guard let selectedRow, bodyScroll.contentSize.height > bodyScroll.bounds.height else { return }
        let box = contentStack.convert(selectedRow.frame, to: bodyScroll)
        bodyScroll.scrollRectToVisible(box.insetBy(dx: 0, dy: -60), animated: false)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }
}
