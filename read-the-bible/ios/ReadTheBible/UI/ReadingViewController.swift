import UIKit

final class ReadingViewController: UIViewController, UIScrollViewDelegate {
    // Two ends of the screen, two rules. Both work the same way — leave on the
    // way down, come back on the way up, always come back near the top, ignore
    // jitter — but they answer different questions.
    //
    // The tab row is asked for as soon as the reader has committed to the page,
    // which is barely any of it: a couple of lines down and the words should
    // have the screen. So it goes at 40pt, comes back inside the first 24, and
    // keeps a small guard so a resting thumb cannot flicker it.
    private static let headerHideAfter: CGFloat = 40
    private static let headerAlwaysShowAbove: CGFloat = 24
    private static let headerJitter: CGFloat = 4
    // The dock is a tool the reader reaches for, not chrome in the way, and it
    // keeps the web's own numbers (src/client/chrome.ts): it only leaves once
    // the reader is really going down the page.
    private static let dockHideAfter: CGFloat = 140
    private static let dockAlwaysShowAbove: CGFloat = 80
    private static let dockJitter: CGFloat = 6
    private static let endReveal: CGFloat = 24
    /// The rise the listening screen enters on — cubic-bezier(.2,.9,.3,1).
    private static let audioEase = UICubicTimingParameters(
        controlPoint1: CGPoint(x: 0.2, y: 0.9),
        controlPoint2: CGPoint(x: 0.3, y: 1)
    )
    private static let audioRise: CGFloat = 10
    private static let columnTop: CGFloat = 12
    /// No tail under the reading: the room the dock stands in is held by the
    /// scroll's bottom inset, and a second helping of it kept the progress bar
    /// from ever reaching the end of the text.
    private static let columnBottom: CGFloat = 0
    /// The dock's 52pt, its 18pt standoff, and air.
    private static let readingTail: CGFloat = 84

    private let scroll = UIScrollView()
    private let column = UIStackView.vertical(spacing: 0)
    private let placeControl = TouchTargetControl()
    private let dateLabel = UILabel.label(font: Theme.ui(11), color: Theme.faint)
    private let dateChevron = UIImageView()
    private let planName = UILabel.label("Loading plan…", font: Theme.ui(13))
    private let ledgerRule = UIView()
    private let ledgerFill = UIView()
    private var ledgerFillWidth: NSLayoutConstraint!
    private let reference = UILabel.label("Today’s reading", font: Theme.ui(22, weight: .semibold), lines: 1)
    private let listen = TouchTargetButton()
    private let checklistButton = TouchTargetButton()
    private let scripture = UILabel.label(font: Theme.reading(), lines: 0)
    private let colophon = UILabel.label(font: Theme.ui(11), color: Theme.faint, lines: 0)
    private let finishButton = ActionButton("Finish this plan")
    private let readingContent = UIStackView.vertical(spacing: 0)
    private let checklistContent = UIStackView.vertical(spacing: 0)
    private let checklistKicker = UILabel.label("SET 1", font: Theme.ui(11), color: Theme.muted)
    private let checklistTitle = UILabel.label("Your next ten", font: Theme.reading(), lines: 1)
    private let checklistRead = TouchTargetButton()
    private let checklistProgress = UILabel.label("0 of 10 read", font: Theme.ui(13), color: Theme.muted)
    private let checklistRows = UIStackView.vertical(spacing: 0)
    private let checklistMessage = UILabel.label(font: Theme.ui(13), color: Theme.muted, lines: 0)
    private let checklistNext = ActionButton("Finish all ten to continue")
    private let checklistLeave = UIButton(type: .system)
    private let audioPlayerView = AudioPlayerView()
    private var readingHeaderViews: [UIView] = []
    private var columnTopConstraint: NSLayoutConstraint!
    private var columnBottomConstraint: NSLayoutConstraint!
    private let emptyState = UIStackView.vertical(spacing: 14)
    private let dock = UIView()
    private let previous = UIButton(type: .system)
    private let nextButton = UIButton(type: .system)
    private let dockPlace = UIButton(type: .system)
    private let appearance = UIButton(type: .system)
    private var dockPlaceWidth: NSLayoutConstraint!
    private let turnFeedback = UISelectionFeedbackGenerator()
    /// Layers whose colour is a snapshot rather than a dynamic UIColor, so the
    /// surface has to be painted onto them by hand when it changes.
    private var themedBorders: [UIView] = []
    private var payload: ReadingsPayload?
    private var profile: BootstrapProfile?
    private var chapterIndex = 0
    /// Set by the last `renderChapter` when it put different words on the page.
    private var scriptureChanged = false
    /// What is standing in for the reading — a load, a failure, a day with
    /// nothing in it. Kept so a change of surface can draw it again.
    private var noticeText: String?
    private var renderedDate: String?
    /// What is on the screen. A network answer that matches it is not redrawn,
    /// so the reader's place survives a refresh that changed nothing.
    private var renderedBootstrap: Bootstrap?
    private var openedReported = false
    private var lastLoaded = Date.distantPast
    private var dockWidthKey: String?
    private var planFraction: CGFloat = 0
    private var loadTask: Task<Void, Never>?
    private var finishRequestID: String?
    private var checklistAdvanceRequestID: String?
    private var checklistDetail = false
    private var lastScrollY: CGFloat = 0
    /// What the scroll asks of each end of the screen. `dockRetracted` is what
    /// the scroll asked for, before the end-of-page reveal has its say;
    /// `dockHidden` is what the dock was actually left in.
    private var headerRetracted = false
    private var dockRetracted = false
    private var dockHidden = false
    private var dockAvailable = false
    private var audioMode = false
    private var playerHeightConstraint: NSLayoutConstraint!
    /// Which crossing between reading and listening is the current one. A tap
    /// that arrives mid-animation starts its own, and the one it interrupted
    /// must not finish its half of the swap on top of it.
    private var audioTransition = 0
    private var audioAnimator: UIViewPropertyAnimator?
    /// The picture the listening screen leaves behind while it fades off the
    /// reading that is already back underneath it.
    private var audioGhost: UIView?

    override func viewDidLoad() {
        super.viewDidLoad()
        configure()
        reload()
        NotificationCenter.default.addObserver(self, selector: #selector(refreshAppearance), name: .readingPreferencesChanged, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(refreshAppearance), name: .themeChanged, object: nil)
        // A system style flip under the "system" surface arrives as a trait
        // change and nothing else: the baked colours in the Scripture and in
        // the dock's title would otherwise stay on the surface they were drawn
        // for, and the dock's reserved middle on the type size it was measured
        // at.
        registerForTraitChanges(
            [UITraitUserInterfaceStyle.self, SurfaceTrait.self, UITraitPreferredContentSizeCategory.self]
        ) { (controller: ReadingViewController, _: UITraitCollection) in
            controller.repaint()
        }
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        // Both of these are measured against the width of the view, which is
        // nothing at all the first time they are asked for.
        updateLedger()
        updateDockWidth()
        // The bar and the hairline are painted from the scroll position and
        // from nowhere else, so a change that moved the text without moving the
        // reader would otherwise leave them where they were.
        paintChrome()
    }

    private func configure() {
        view.backgroundColor = Theme.paper
        scroll.delegate = self
        scroll.alwaysBounceVertical = true
        scroll.contentInset.bottom = Self.readingTail
        // The reading-progress bar is this indicator, drawn better. Two of them
        // is one too many (global.css, @media display-mode: standalone).
        scroll.showsVerticalScrollIndicator = false
        // The header's room arrives as safe area, and the listening screen does
        // not scroll — under the default behaviour a non-scrollable axis gets no
        // inset at all, and the player's own head row was laid out beneath the
        // header, with no way back to the reading.
        scroll.contentInsetAdjustmentBehavior = .always
        view.addSubview(scroll)
        scroll.pin(to: view)
        scroll.addSubview(column)
        column.translatesAutoresizingMaskIntoConstraints = false
        columnTopConstraint = column.topAnchor.constraint(equalTo: scroll.contentLayoutGuide.topAnchor, constant: Self.columnTop)
        columnBottomConstraint = column.bottomAnchor.constraint(equalTo: scroll.contentLayoutGuide.bottomAnchor, constant: -Self.columnBottom)
        NSLayoutConstraint.activate([
            columnTopConstraint,
            column.leadingAnchor.constraint(equalTo: scroll.frameLayoutGuide.leadingAnchor, constant: 22),
            column.trailingAnchor.constraint(equalTo: scroll.frameLayoutGuide.trailingAnchor, constant: -22),
            columnBottomConstraint,
        ])

        configurePlace()
        ledgerRule.backgroundColor = Theme.rule
        readingHeaderViews.append(ledgerRule)
        // A point, not a device pixel: the web draws this rule at 1 CSS px.
        ledgerRule.heightAnchor.constraint(equalToConstant: 1).isActive = true
        ledgerRule.addSubview(ledgerFill)
        ledgerFill.backgroundColor = Theme.ink
        ledgerFill.translatesAutoresizingMaskIntoConstraints = false
        ledgerFillWidth = ledgerFill.widthAnchor.constraint(equalToConstant: 0)
        NSLayoutConstraint.activate([
            ledgerFill.leadingAnchor.constraint(equalTo: ledgerRule.leadingAnchor),
            ledgerFill.topAnchor.constraint(equalTo: ledgerRule.topAnchor),
            ledgerFill.bottomAnchor.constraint(equalTo: ledgerRule.bottomAnchor),
            ledgerFillWidth,
        ])
        column.addArrangedSubview(ledgerRule)
        column.setCustomSpacing(22, after: column.arrangedSubviews.last!)

        configureListen()
        configureChecklistButton()
        let modes = UIStackView.horizontal([listen, checklistButton], spacing: 7)
        modes.alignment = .center
        let listenRow = UIStackView.horizontal([reference, UIView(), modes], spacing: 14)
        listenRow.alignment = .center
        listen.setContentCompressionResistancePriority(.required, for: .horizontal)
        readingContent.addArrangedSubview(listenRow)
        readingContent.setCustomSpacing(20, after: listenRow)
        readingContent.addArrangedSubview(scripture)
        readingContent.setCustomSpacing(28, after: scripture)
        readingContent.addArrangedSubview(HairlineView())
        readingContent.setCustomSpacing(22, after: readingContent.arrangedSubviews.last!)
        readingContent.addArrangedSubview(colophon)
        readingContent.setCustomSpacing(24, after: colophon)
        finishButton.isHidden = true
        finishButton.addTarget(self, action: #selector(finishPlan), for: .touchUpInside)
        readingContent.addArrangedSubview(finishButton)
        column.addArrangedSubview(readingContent)

        configureChecklist()
        column.addArrangedSubview(checklistContent)

        audioPlayerView.isHidden = true
        column.addArrangedSubview(audioPlayerView)
        // Active only while listening: kept on while the player is hidden, this
        // link plus the player's internal minimums lets the engine shrink the
        // scroll frame instead of the player.
        // Against the safe area rather than the scroll's frame: the frame now
        // runs under the header, and the player has to fit in what is left.
        playerHeightConstraint = audioPlayerView.heightAnchor.constraint(
            greaterThanOrEqualTo: view.safeAreaLayoutGuide.heightAnchor,
            constant: -22
        )
        audioPlayerView.onClose = { [weak self] in self?.closeAudio() }
        audioPlayerView.onChecklist = { [weak self] in
            self?.exitAudio(animated: false)
            self?.showChecklist()
        }
        audioPlayerView.onChooseChapter = { [weak self] in self?.openAudioChapterList() }
        emptyState.alignment = .fill
        emptyState.isHidden = true
        column.addArrangedSubview(emptyState)

        configureDock()
    }

    /// One line over the rule, and two things on it: what is being read on the
    /// left, and the day it belongs to on the right — the day being the way to
    /// another one. A "TODAY" caption used to hold a 44pt row of its own above
    /// this, with the date across the screen from it and the day count on a
    /// third line; that is a band of empty paper and two greys saying what the
    /// rule under them and the dock already say. The date reads as 30pt of
    /// small type and answers to a 44pt finger.
    private func configurePlace() {
        dateLabel.numberOfLines = 1
        dateLabel.lineBreakMode = .byTruncatingTail
        dateChevron.image = UIImage(systemName: "chevron.down", withConfiguration: UIImage.SymbolConfiguration(pointSize: 9, weight: .semibold))
        dateChevron.tintColor = Theme.faint
        dateChevron.contentMode = .center
        dateChevron.setContentHuggingPriority(.required, for: .horizontal)
        dateChevron.setContentCompressionResistancePriority(.required, for: .horizontal)
        let caption = UIStackView.horizontal([dateLabel, dateChevron], spacing: 4)
        caption.alignment = .center
        caption.isUserInteractionEnabled = false
        placeControl.addSubview(caption)
        caption.pin(to: placeControl)
        placeControl.heightAnchor.constraint(greaterThanOrEqualToConstant: 30).isActive = true
        placeControl.addTarget(self, action: #selector(openPlace), for: .touchUpInside)
        placeControl.isAccessibilityElement = true
        placeControl.accessibilityTraits = .button
        placeControl.accessibilityLabel = "Today"
        planName.numberOfLines = 1
        planName.lineBreakMode = .byTruncatingTail
        // A long plan name gives way before the date does: the date is the one
        // thing on the line that can be tapped.
        planName.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        let row = UIStackView.horizontal([planName, UIView(), placeControl], spacing: 12)
        row.alignment = .center
        readingHeaderViews.append(row)
        column.addArrangedSubview(row)
        column.setCustomSpacing(10, after: row)
    }

    private func configureListen() {
        // "1 Thessalonians" is a heading, not a paragraph: it holds one line and
        // gives up a little of its size rather than breaking in two.
        reference.adjustsFontSizeToFitWidth = true
        reference.minimumScaleFactor = 0.62
        reference.allowsDefaultTighteningForTruncation = true
        reference.lineBreakMode = .byTruncatingTail
        reference.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        var configuration = UIButton.Configuration.plain()
        // A configured button draws its own title and drops titleLabel?.font,
        // so the face has to arrive through the transformer or the pill says
        // "Listen" in system sans at 17.
        configuration.titleFont(Theme.ui(12))
        configuration.title = "Listen"
        configuration.image = UIImage(systemName: "play.fill")
        configuration.preferredSymbolConfigurationForImage = UIImage.SymbolConfiguration(pointSize: 9, weight: .semibold)
        configuration.imagePadding = 6
        configuration.contentInsets = NSDirectionalEdgeInsets(top: 0, leading: 13, bottom: 0, trailing: 13)
        configuration.baseForegroundColor = Theme.ink
        configuration.background.strokeColor = Theme.rule
        configuration.background.strokeWidth = 1
        configuration.background.cornerRadius = 17
        listen.configuration = configuration
        listen.accessibilityLabel = "Listen"
        // 34pt is the pill the design asks for; 44 is the finger that has to
        // find it, and point(inside:) is what keeps the two apart.
        listen.heightAnchor.constraint(equalToConstant: 34).isActive = true
        listen.addTarget(self, action: #selector(playAudio), for: .touchUpInside)
    }

    private func configureChecklistButton() {
        var configuration = UIButton.Configuration.plain()
        configuration.titleFont(Theme.ui(12))
        configuration.title = "Checklist"
        configuration.image = UIImage(systemName: "checklist")
        configuration.preferredSymbolConfigurationForImage = UIImage.SymbolConfiguration(pointSize: 10, weight: .regular)
        configuration.imagePadding = 6
        configuration.contentInsets = NSDirectionalEdgeInsets(top: 0, leading: 12, bottom: 0, trailing: 12)
        configuration.baseForegroundColor = Theme.ink
        configuration.background.strokeColor = Theme.rule
        configuration.background.strokeWidth = 1
        configuration.background.cornerRadius = 17
        checklistButton.configuration = configuration
        checklistButton.accessibilityLabel = "Use the checklist"
        checklistButton.heightAnchor.constraint(equalToConstant: 34).isActive = true
        checklistButton.isHidden = true
        checklistButton.addTarget(self, action: #selector(openChecklist), for: .touchUpInside)
    }

    private func configureChecklist() {
        checklistContent.isHidden = true
        checklistKicker.letterSpacing(0.13)
        checklistTitle.adjustsFontSizeToFitWidth = true
        checklistTitle.minimumScaleFactor = 0.75
        checklistTitle.font = Theme.reading().withSize(35)
        var readConfiguration = UIButton.Configuration.plain()
        readConfiguration.titleFont(Theme.ui(12))
        readConfiguration.title = "Read"
        readConfiguration.contentInsets = NSDirectionalEdgeInsets(top: 0, leading: 13, bottom: 0, trailing: 13)
        readConfiguration.baseForegroundColor = Theme.ink
        readConfiguration.background.strokeColor = Theme.rule
        readConfiguration.background.strokeWidth = 1
        readConfiguration.background.cornerRadius = 17
        checklistRead.configuration = readConfiguration
        checklistRead.heightAnchor.constraint(equalToConstant: 34).isActive = true
        checklistRead.addTarget(self, action: #selector(readChecklist), for: .touchUpInside)
        let heading = UIStackView.horizontal([UIStackView.vertical([checklistKicker, checklistTitle], spacing: 5), UIView(), checklistRead], spacing: 18)
        heading.alignment = .center
        checklistContent.addArrangedSubview(heading)
        checklistContent.setCustomSpacing(10, after: heading)
        checklistContent.addArrangedSubview(checklistProgress)
        checklistContent.setCustomSpacing(25, after: checklistProgress)
        checklistRows.addArrangedSubview(HairlineView())
        checklistContent.addArrangedSubview(checklistRows)
        checklistContent.setCustomSpacing(16, after: checklistRows)
        checklistContent.addArrangedSubview(checklistMessage)
        checklistContent.setCustomSpacing(8, after: checklistMessage)
        checklistNext.isEnabled = false
        checklistNext.addTarget(self, action: #selector(advanceChecklist), for: .touchUpInside)
        checklistContent.addArrangedSubview(checklistNext)
        checklistLeave.setTitle("Return to daily readings", for: .normal)
        checklistLeave.setTitleColor(Theme.muted, for: .normal)
        checklistLeave.titleLabel?.font = Theme.ui(14)
        checklistLeave.heightAnchor.constraint(greaterThanOrEqualToConstant: 44).isActive = true
        checklistLeave.addTarget(self, action: #selector(leaveChecklist), for: .touchUpInside)
        checklistContent.addArrangedSubview(checklistLeave)
    }

    private func configureDock() {
        dock.backgroundColor = Theme.paper
        dock.layer.cornerRadius = 26
        dock.layer.cornerCurve = .continuous
        dock.layer.borderWidth = hairline
        dock.layer.borderColor = Theme.rule.resolvedColor(with: traitCollection).cgColor
        dock.layer.shadowColor = UIColor.black.cgColor
        dock.layer.shadowOpacity = 0.08
        dock.layer.shadowRadius = 16
        dock.layer.shadowOffset = CGSize(width: 0, height: 5)
        view.addSubview(dock)
        dock.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            dock.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            dock.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor, constant: -18),
            dock.heightAnchor.constraint(equalToConstant: 52),
        ])
        previous.setTitle("←", for: .normal)
        nextButton.setTitle("→", for: .normal)
        appearance.setTitle("Aa", for: .normal)
        for button in [previous, nextButton, dockPlace, appearance] {
            button.setTitleColor(Theme.ink, for: .normal)
            button.setTitleColor(Theme.hair, for: .disabled)
            button.titleLabel?.font = Theme.ui(button === dockPlace ? 13 : 17)
        }
        previous.accessibilityLabel = "Previous chapter"
        nextButton.accessibilityLabel = "Next chapter"
        appearance.accessibilityLabel = "Type and surface"
        previous.addTarget(self, action: #selector(previousChapter), for: .touchUpInside)
        nextButton.addTarget(self, action: #selector(nextChapter), for: .touchUpInside)
        dockPlace.addTarget(self, action: #selector(openChapterList), for: .touchUpInside)
        appearance.addTarget(self, action: #selector(openAppearance), for: .touchUpInside)
        previous.widthAnchor.constraint(equalToConstant: 44).isActive = true
        nextButton.widthAnchor.constraint(equalToConstant: 44).isActive = true
        appearance.widthAnchor.constraint(equalToConstant: 44).isActive = true
        // The middle says where in the day the reader is and nothing else. The
        // reference was already at the top of the page in 22pt type; down here
        // it was a truncated second copy of it, and it changed width under the
        // arrows every time the page turned.
        dockPlaceWidth = dockPlace.widthAnchor.constraint(equalToConstant: 74)
        dockPlaceWidth.isActive = true
        dockPlace.titleLabel?.numberOfLines = 1
        let divider = UIView(); divider.backgroundColor = Theme.rule
        divider.translatesAutoresizingMaskIntoConstraints = false
        divider.widthAnchor.constraint(equalToConstant: hairline).isActive = true
        let row = UIStackView.horizontal([previous, dockPlace, nextButton, divider, appearance])
        row.distribution = .fill
        dock.addSubview(row)
        row.pin(to: dock, insets: UIEdgeInsets(top: 0, left: 10, bottom: 0, right: 10))
        dock.isHidden = true
    }

    /// Whether coming back to the app should ask the server anything: a day
    /// that has turned over, or a page that has been sitting a while.
    var needsRefresh: Bool {
        guard let rendered = renderedBootstrap else { return true }
        if OfflineStore.date(in: rendered.profile.timeZone) != rendered.date { return true }
        return Date().timeIntervalSince(lastLoaded) > 60
    }

    /// The device's snapshot first, the network second, and a redraw only if
    /// the two differ (index.astro's bootstrapSignature gate). `reset` is for a
    /// restored profile, where what is on the screen belongs to someone else.
    func reload(reset: Bool = false) {
        loadTask?.cancel()
        if reset {
            renderedBootstrap = nil
            renderedDate = nil
            checklistDetail = false
        }
        if renderedBootstrap == nil {
            reference.setText("Today’s reading")
            showNotice("Loading today’s reading…")
            listen.isEnabled = false
        }
        let early = APIClient.shared.takeEarlyBootstrap()
        loadTask = Task { @MainActor [weak self] in
            guard let self else { return }
            if self.renderedBootstrap == nil, let cached = await APIClient.shared.cachedBootstrap() {
                if Task.isCancelled { return }
                self.apply(cached, source: "device")
            }
            do {
                let fresh: Bootstrap
                if let early { fresh = try await early.value }
                else { fresh = try await APIClient.shared.freshBootstrap() }
                try Task.checkCancellation()
                self.lastLoaded = Date()
                self.apply(fresh)
                self.presentOnboardingIfNeeded(fresh)
            } catch {
                if error is CancellationError { return }
                guard self.renderedBootstrap == nil else { return }
                self.showNotice("Today’s reading could not be loaded. Check your connection and try again.")
            }
        }
    }

    /// What stands where the chapter would be when there is no chapter to put
    /// there — loading, a failed load, a day with nothing scheduled. The line
    /// under the reference that used to carry these is gone: it spent the rest
    /// of its life repeating the dock and the colophon.
    private func showNotice(_ text: String) {
        noticeText = text
        let notice = NSAttributedString(string: text, attributes: [.font: Theme.ui(14), .foregroundColor: Theme.muted])
        scriptureChanged = scripture.attributedText?.string != notice.string
        scripture.attributedText = notice
    }

    private func apply(_ bootstrap: Bootstrap, source: String = "network") {
        guard renderedBootstrap != bootstrap else { return }
        renderedBootstrap = bootstrap
        profile = bootstrap.profile
        UserDefaults.standard.set(bootstrap.profile.fontPreference.rawValue, forKey: "readingFont")
        render(bootstrap.readingsPayload)
        if bootstrap.plan?.pacing == "manual" {
            Task { @MainActor [weak self] in
                guard let self else { return }
                do {
                    if let state = try await ChecklistSyncStore.shared.flush() {
                        self.replaceChecklist(state)
                        if let current = self.payload { self.cacheChecklistPayload(current) }
                        self.renderChecklist()
                    }
                } catch {
                    // Desired-state writes remain queued for the next launch,
                    // reconnect, tap, or explicit attempt to advance.
                }
            }
        }
        if !openedReported {
            openedReported = true
            Analytics.track("reading_opened", [
                "source": source, "plan": bootstrap.plan?.id ?? "none",
                "translation": bootstrap.translation.id, "chapters": bootstrap.readings.count,
            ])
        }
    }

    /// Off the first paint. The check is cheap; the POST behind it is not, and
    /// nothing about it belongs on the way to the reading.
    private func presentOnboardingIfNeeded(_ bootstrap: Bootstrap) {
        guard shouldShowOnboarding(bootstrap.profile) else { return }
        Task(priority: .utility) { @MainActor [weak self] in
            guard let self, self.viewIfLoaded?.window != nil, self.presentedViewController == nil else { return }
            try? await APIClient.shared.saveOnboarding("seen")
            guard self.presentedViewController == nil else { return }
            self.present(OnboardingViewController(bootstrap: bootstrap) { [weak self] in self?.reload() }, animated: false)
        }
    }

    func cancelLoading() {
        loadTask?.cancel()
        loadTask = nil
    }

    private func shouldShowOnboarding(_ profile: BootstrapProfile) -> Bool {
        guard !UserDefaults.standard.bool(forKey: "onboardingAnswered") else { return false }
        return profile.isNewReader && profile.onboarding != "completed" && profile.onboarding != "skipped"
    }

    private func render(_ payload: ReadingsPayload) {
        // The chapter the reader was on belongs to the day they were on. A new
        // day — a shift, a rollover, a restore — opens at its first chapter.
        let wasReading = self.payload?.readings[safe: chapterIndex]?.reference
        let dayChanged = renderedDate != payload.date
        if dayChanged { chapterIndex = 0 }
        renderedDate = payload.date
        self.payload = payload
        chapterIndex = min(max(0, chapterIndex), max(0, payload.readings.count - 1))
        let manual = payload.plan?.pacing == "manual"
        dateLabel.setText(payload.dateLabel.uppercased())
        let canPlace = !manual && payload.plan != nil && (payload.plan?.controls?.shiftDays ?? true)
        placeControl.isEnabled = canPlace
        placeControl.isHidden = manual
        dateChevron.isHidden = !canPlace
        placeControl.accessibilityLabel = canPlace ? "Today, \(payload.dateLabel). Change the day." : "Today, \(payload.dateLabel)"
        let wasFraction = planFraction
        if let plan = payload.plan {
            planName.setText(plan.name)
            planFraction = plan.kind == "finite" ? min(1, CGFloat(plan.day) / CGFloat(max(1, plan.totalDays ?? plan.day))) : 0
        } else {
            planName.setText("Reading plan")
            planFraction = 0
        }
        checklistButton.setHidden(!(payload.plan?.controls?.checklist ?? false))
        audioPlayerView.showsChecklist = manual
        // A day gained is a day the ledger walks, not one it jumps.
        updateLedger(animated: wasFraction != planFraction && wasFraction > 0)
        if payload.readings.isEmpty {
            exitAudio(animated: false)
            renderEmpty(payload)
            setDockAvailable(false)
            return
        }
        emptyState.isHidden = true
        if manual && !checklistDetail && !audioMode {
            showChecklist(reset: dayChanged)
            return
        }
        checklistContent.isHidden = true
        readingContent.isHidden = audioMode
        setDockAvailable(!audioMode)
        updateDockWidth()
        renderChapter()
        guard !audioMode else { return }
        // A refresh that lands on the same chapter of the same day is not a
        // reason to throw the reader back to the top of it.
        if dayChanged || payload.readings[safe: chapterIndex]?.reference != wasReading {
            resetScroll()
            revealChrome()
        } else {
            paintChrome()
        }
        settleReading()
    }

    private func updateLedger(animated: Bool = false) {
        let width = max(0, view.bounds.width - 44) * planFraction
        guard ledgerFillWidth.constant != width else { return }
        ledgerFillWidth.constant = width
        guard animated, Theme.motion, view.window != nil else { return }
        UIView.animate(withDuration: 0.3, delay: 0, options: [.beginFromCurrentState, .curveEaseInOut]) {
            self.ledgerRule.layoutIfNeeded()
        }
    }

    private func renderChapter() {
        guard let payload, payload.readings.indices.contains(chapterIndex) else {
            reference.setText(payload?.finale == nil ? "Choose a reading plan" : "Plan complete")
            showNotice("Open About to choose what you’ll read next.")
            listen.setHidden(true)
            setDockAvailable(false)
            return
        }
        let chapter = payload.readings[chapterIndex]
        noticeText = nil
        reference.setText(chapter.reference)
        // Whether the words themselves moved, or the same ones are only being
        // drawn again in another face. The face is a redraw; the words are a
        // page turn, and only a page turn is worth animating.
        let verses = attributedVerses(chapter.verses)
        scriptureChanged = scripture.attributedText?.string != verses.string
        scripture.attributedText = verses
        let planCredit: String
        if let plan = payload.plan, let attribution = plan.attribution {
            planCredit = "\n\n\(plan.name) · \(attribution)."
        } else { planCredit = "" }
        colophon.setText(chapter.editionName.map { "Scripture from the \($0). Public domain.\(planCredit)" } ?? "Scripture from the \(payload.translation.name). \(payload.translation.note)\(planCredit)")
        dockPlace.setAttributedTitle(dockTitle(at: chapterIndex, of: payload.readings.count), for: .normal)
        dockPlace.accessibilityLabel = "Chapter \(chapterIndex + 1) of \(payload.readings.count) today. Choose a chapter."
        previous.isEnabled = chapterIndex > 0
        nextButton.isEnabled = chapterIndex + 1 < payload.readings.count
        listen.setHidden(chapter.audio == nil)
        listen.isEnabled = chapter.audio != nil
        finishButton.setHidden(!(payload.plan?.isFinalDay == true && chapterIndex == payload.readings.count - 1))
    }

    private func checklistKey(_ reading: Reading) -> ChecklistReadingKey? {
        guard let trackID = reading.trackId, let position = reading.position else { return nil }
        return ChecklistReadingKey(trackId: trackID, position: position, bookCode: reading.bookCode, chapter: reading.chapter)
    }

    private func projectedChecklist() -> ChecklistState? {
        guard let payload, let plan = payload.plan, let state = payload.checklist else { return nil }
        return ChecklistSyncStore.shared.projected(state, planID: plan.id)
    }

    private func replaceChecklist(_ state: ChecklistState) {
        guard let old = payload else { return }
        payload = ReadingsPayload(
            date: old.date, dateLabel: old.dateLabel, rewindAvailable: old.rewindAvailable,
            translation: old.translation, readings: old.readings, plan: old.plan, checklist: state,
            planRevision: old.planRevision, planStates: old.planStates, history: old.history,
            finale: old.finale, delivery: old.delivery
        )
    }

    private func cacheChecklistPayload(_ next: ReadingsPayload) {
        payload = next
        if let profile { OfflineStore.shared.save(OfflineStore.shared.makeBootstrap(next, profile: profile)) }
    }

    private func showChecklist(reset: Bool = true) {
        guard payload?.plan?.pacing == "manual" else { return }
        checklistDetail = false
        readingContent.isHidden = true
        audioPlayerView.isHidden = true
        emptyState.isHidden = true
        checklistContent.isHidden = false
        setDockAvailable(false)
        renderChecklist()
        if reset { resetScroll() }
        revealChrome()
    }

    private func renderChecklist(focusIndex: Int? = nil) {
        guard let payload, let plan = payload.plan, let state = projectedChecklist() else { return }
        let checked = Set(state.checked.map { "\($0.trackId)|\($0.position)|\($0.bookCode)|\($0.chapter)" })
        var focusTarget: UIButton?
        checklistKicker.setText("SET \(state.set)")
        checklistProgress.setText("\(checked.count) of \(payload.readings.count) read")
        checklistRows.arrangedSubviews.forEach { $0.removeFromSuperview() }
        checklistRows.addArrangedSubview(HairlineView())
        for (index, reading) in payload.readings.enumerated() {
            guard let key = checklistKey(reading) else { continue }
            let identity = "\(key.trackId)|\(key.position)|\(key.bookCode)|\(key.chapter)"
            let row = ChecklistRow(reading: reading, checked: checked.contains(identity))
            row.onCheck = { [weak self] in self?.toggleChecklist(index) }
            row.onRead = { [weak self] in self?.openChecklistReading(index) }
            if focusIndex == index { focusTarget = row.checkButton }
            checklistRows.addArrangedSubview(row)
            checklistRows.addArrangedSubview(HairlineView(color: index + 1 == payload.readings.count ? Theme.rule : Theme.hair))
        }
        let pending = ChecklistSyncStore.shared.hasPending(planID: plan.id, set: state.set)
        checklistNext.isEnabled = state.canAdvance && !pending
        checklistNext.setConfiguredTitle(
            state.canAdvance
                ? pending ? "Syncing your checks…" : "Start the next set"
                : "Finish \(max(0, payload.readings.count - checked.count)) more to continue"
        )
        checklistMessage.setText(pending ? "Saved on this device. Your checks will sync when you’re online." : "")
        if UIAccessibility.isVoiceOverRunning, let focusTarget {
            UIAccessibility.post(notification: .layoutChanged, argument: focusTarget)
        }
    }

    private func toggleChecklist(_ index: Int) {
        guard let payload, let plan = payload.plan, let state = projectedChecklist(),
              let reading = payload.readings[safe: index], let key = checklistKey(reading) else { return }
        let checked = !state.checked.contains(key)
        var next = state.checked.filter { $0 != key }
        if checked { next.append(key) }
        let projected = ChecklistState(
            pacing: state.pacing, set: state.set, checked: next,
            canAdvance: next.count == payload.readings.count
        )
        replaceChecklist(projected)
        ChecklistSyncStore.shared.enqueue(PendingChecklistCheck(
            planId: plan.id, set: state.set, key: key, checked: checked, reference: reading.reference
        ))
        Analytics.track("chapter_checked", ["plan": plan.id, "checked": checked, "reference": reading.reference])
        renderChecklist(focusIndex: index)
        Task { @MainActor [weak self] in
            guard let self else { return }
            do {
                if let authoritative = try await ChecklistSyncStore.shared.flush() {
                    self.replaceChecklist(authoritative)
                    if let current = self.payload { self.cacheChecklistPayload(current) }
                }
                self.renderChecklist(focusIndex: index)
            } catch {
                if case APIError.conflict = error {
                    self.reload()
                } else {
                    self.checklistMessage.setText("Saved on this device. Your checks will sync when you’re online.")
                }
            }
        }
    }

    private func openChecklistReading(_ index: Int) {
        checklistDetail = true
        checklistContent.isHidden = true
        readingContent.isHidden = false
        setDockAvailable(true)
        showChapter(index)
    }

    private func showChapter(_ index: Int) {
        if index != chapterIndex, let payload {
            Analytics.track("chapter_turned", [
                "index": index + 1, "of": payload.readings.count, "reference": payload.readings[safe: index]?.reference ?? "",
            ])
        }
        chapterIndex = index
        renderChapter()
        resetScroll()
        revealChrome()
        settleReading()
    }

    /// New words settle onto the page rather than replacing the old ones between
    /// two frames. Only the body of the reading is faded: the reference and the
    /// line under it dissolve on their own as they are set, and by the time this
    /// runs the page is already back at its top.
    private func settleReading() {
        guard scriptureChanged else { return }
        scriptureChanged = false
        guard Theme.motion, !audioMode, view.window != nil else { scripture.alpha = 1; return }
        scripture.alpha = 0
        UIView.animate(withDuration: 0.24, delay: 0, options: [.beginFromCurrentState, .curveEaseOut]) {
            self.scripture.alpha = 1
        }
    }

    private func resetScroll() {
        scroll.setContentOffset(CGPoint(x: 0, y: -scroll.adjustedContentInset.top), animated: false)
        lastScrollY = 0
        (parent as? AppContainerViewController)?.setReadingProgress(0)
    }

    private func renderEmpty(_ payload: ReadingsPayload) {
        readingContent.isHidden = true
        checklistContent.isHidden = true
        audioPlayerView.isHidden = true
        emptyState.isHidden = false
        emptyState.arrangedSubviews.forEach { $0.removeFromSuperview() }
        themedBorders.removeAll()
        let title: String
        let copy: String
        if let finale = payload.finale {
            let mark = UILabel.label("✓", font: Theme.reading())
            mark.textAlignment = .center
            mark.layer.borderWidth = hairline
            mark.layer.cornerRadius = 42
            mark.translatesAutoresizingMaskIntoConstraints = false
            themedBorders.append(mark)
            NSLayoutConstraint.activate([mark.widthAnchor.constraint(equalToConstant: 84), mark.heightAnchor.constraint(equalToConstant: 84)])
            let holder = UIStackView.horizontal([UIView(), mark, UIView()])
            emptyState.addArrangedSubview(holder)
            emptyState.setCustomSpacing(24, after: holder)
            title = "You finished."
            copy = finale.name
            let values = [
                ("\(finale.stats.days)", "DAYS"),
                ("\(finale.stats.chapters)", "CHAPTERS"),
                ("\(finale.stats.uniqueBooks)", "BOOKS"),
            ]
            let cells = values.map { value, caption -> UIView in
                let number = UILabel.label(value, font: Theme.reading()); number.textAlignment = .center
                let label = UILabel.label(caption, font: Theme.ui(11), color: Theme.faint); label.textAlignment = .center; label.letterSpacing(0.12)
                return UIStackView.vertical([number, label], spacing: 4)
            }
            let stats = UIStackView.horizontal(cells)
            stats.distribution = .fillEqually
            stats.isLayoutMarginsRelativeArrangement = true
            stats.layoutMargins = UIEdgeInsets(top: 18, left: 0, bottom: 18, right: 0)
            stats.layer.borderWidth = hairline
            themedBorders.append(stats)
            emptyState.addArrangedSubview(stats)
        } else if payload.plan?.status == "complete" {
            title = "You finished."
            copy = payload.plan?.name ?? "Your reading plan is complete."
        } else {
            title = "No plan"
            copy = "Nothing is scheduled. Choose a plan and today becomes day one."
        }
        refreshLayerColors()
        let heading = UILabel.label(title, font: Theme.reading(), lines: 0)
        heading.textAlignment = .center
        let message = UILabel.label(copy, font: Theme.ui(14), color: Theme.muted, lines: 0)
        message.textAlignment = .center
        let choose = ActionButton("Choose what’s next")
        choose.addAction(UIAction { [weak self] _ in (self?.parent as? AppContainerViewController)?.show(.about) }, for: .touchUpInside)
        emptyState.insertArrangedSubview(heading, at: min(1, emptyState.arrangedSubviews.count))
        emptyState.insertArrangedSubview(message, at: min(2, emptyState.arrangedSubviews.count))
        emptyState.addArrangedSubview(choose)
        // The end of a plan arrives where the reading was. It comes up into the
        // room the reading left rather than being printed into it.
        guard Theme.motion, view.window != nil else { emptyState.alpha = 1; emptyState.transform = .identity; return }
        emptyState.alpha = 0
        emptyState.transform = CGAffineTransform(translationX: 0, y: 8)
        UIView.animate(withDuration: 0.32, delay: 0.04, options: [.beginFromCurrentState, .curveEaseOut]) {
            self.emptyState.alpha = 1
            self.emptyState.transform = .identity
        }
    }

    /// One paragraph style, on every run, with the line height nailed to the
    /// reader's leading — the web's `line-height`, which is a box the line is
    /// set in rather than a gap added under it. Hanging the leading off
    /// lineSpacing instead left it at zero the moment a scaled face outgrew it,
    /// and left the number runs out of the style altogether: a line carrying a
    /// raised verse number stood taller than the line under it.
    private func attributedVerses(_ verses: [Verse]) -> NSAttributedString {
        let font = Theme.reading()
        let metrics = UIFontMetrics(forTextStyle: .body)
        let leading = max(metrics.scaledValue(for: Theme.readingLeading), font.lineHeight)
        let paragraph = NSMutableParagraphStyle()
        paragraph.minimumLineHeight = leading
        paragraph.maximumLineHeight = leading
        paragraph.lineSpacing = 0
        paragraph.paragraphSpacing = 0
        // Apparatus, not text: the interface face, small, faint and raised. The
        // raise costs nothing now the line height is fixed. Both dictionaries
        // and the small face are the same for every verse in the chapter.
        let numberAttributes: [NSAttributedString.Key: Any] = [
            .font: Theme.ui(9), .foregroundColor: Theme.faint, .baselineOffset: 4,
        ]
        let textAttributes: [NSAttributedString.Key: Any] = [.font: font, .foregroundColor: Theme.ink]
        let spaceAttributes: [NSAttributedString.Key: Any] = [.font: font]
        let result = NSMutableAttributedString()
        for (index, verse) in verses.enumerated() {
            if index > 0 { result.append(NSAttributedString(string: " ", attributes: spaceAttributes)) }
            result.append(NSAttributedString(string: "\(verse.verse)\u{202F}", attributes: numberAttributes))
            result.append(NSAttributedString(string: verse.text, attributes: textAttributes))
        }
        result.addAttribute(.paragraphStyle, value: paragraph, range: NSRange(location: 0, length: result.length))
        return result
    }

    /// Where the reader is in the day, and nothing else: "3 of 10". Tabular, so
    /// the arrows on either side of it never move.
    private func dockTitle(at index: Int, of total: Int) -> NSAttributedString {
        NSAttributedString(
            string: "\(index + 1) of \(total)",
            attributes: [.font: Theme.ui(13, tabular: true), .foregroundColor: Theme.muted]
        )
    }

    /// The dock's middle is measured once a day, against the last chapter of it,
    /// so it holds still while the reader pages through — and gives, rather than
    /// pushing the arrows off a narrow screen.
    private func updateDockWidth() {
        guard let payload, !payload.readings.isEmpty else { return }
        let key = "\(payload.readings.count)|\(view.bounds.width)|\(traitCollection.preferredContentSizeCategory.rawValue)"
        guard key != dockWidthKey else { return }
        dockWidthKey = key
        let widest = dockTitle(at: payload.readings.count - 1, of: payload.readings.count).size().width
        let fixed: CGFloat = 20 + 44 * 3 + hairline
        let room = max(64, view.bounds.width - 24 - fixed)
        dockPlaceWidth.constant = min(room, max(64, (widest + 22).rounded(.up)))
    }

    /// One device pixel, for the places that genuinely want one.
    private var hairline: CGFloat { 1 / max(1, traitCollection.displayScale) }

    @objc private func previousChapter() {
        guard chapterIndex > 0 else { return }
        turnFeedback.selectionChanged()
        turnFeedback.prepare()
        showChapter(chapterIndex - 1)
    }

    @objc private func nextChapter() {
        guard let payload, chapterIndex + 1 < payload.readings.count else { return }
        turnFeedback.selectionChanged()
        turnFeedback.prepare()
        showChapter(chapterIndex + 1)
    }

    @objc private func openChecklist() {
        guard let payload, let plan = payload.plan else { return }
        if plan.pacing == "manual" {
            showChecklist()
            return
        }
        let sheet = ChecklistPacingSheet(
            title: "Read at your own pace",
            copy: "Your current ten will stay until you check every reading and start the next set.",
            action: "Use the checklist",
            cancel: "Not now",
            onConflict: { [weak self] in self?.reload() }
        ) { [weak self] in
            guard let self else { return }
            let next = try await APIClient.shared.saveChecklistPacing("manual", planID: plan.id, revision: payload.planRevision)
            self.checklistDetail = false
            self.cacheChecklistPayload(next)
            self.render(next)
        }
        present(sheet, animated: false)
    }

    @objc private func readChecklist() {
        guard let payload, let state = projectedChecklist() else { return }
        let first = payload.readings.firstIndex { reading in
            guard let key = checklistKey(reading) else { return false }
            return !state.checked.contains(key)
        } ?? 0
        openChecklistReading(first)
    }

    @objc private func leaveChecklist() {
        guard let payload, let plan = payload.plan else { return }
        let sheet = ChecklistPacingSheet(
            title: "Return to daily readings",
            copy: "This set stays as today’s reading. Tomorrow moves with the calendar again.",
            action: "Return to daily readings",
            cancel: "Keep my checklist",
            onConflict: { [weak self] in self?.reload() }
        ) { [weak self] in
            guard let self else { return }
            let next = try await APIClient.shared.saveChecklistPacing("calendar", planID: plan.id, revision: payload.planRevision)
            self.checklistDetail = false
            self.cacheChecklistPayload(next)
            self.render(next)
        }
        present(sheet, animated: false)
    }

    @objc private func advanceChecklist() {
        guard let payload, let plan = payload.plan, let state = projectedChecklist(), state.canAdvance else { return }
        checklistNext.isEnabled = false
        checklistNext.setConfiguredTitle("Starting the next set…")
        let requestID = checklistAdvanceRequestID ?? UUID().uuidString.lowercased()
        checklistAdvanceRequestID = requestID
        Task { @MainActor [weak self] in
            guard let self else { return }
            do {
                if let authoritative = try await ChecklistSyncStore.shared.flush() {
                    self.replaceChecklist(authoritative)
                }
                guard !ChecklistSyncStore.shared.hasPending(planID: plan.id, set: state.set) else {
                    self.checklistMessage.setText("Connect to start the next set.")
                    self.renderChecklist()
                    return
                }
                let next = try await APIClient.shared.advanceChecklist(
                    planID: plan.id, revision: payload.planRevision, requestID: requestID
                )
                self.checklistAdvanceRequestID = nil
                self.checklistDetail = false
                self.cacheChecklistPayload(next)
                self.render(next)
                self.showChecklist()
            } catch {
                self.checklistMessage.setText(error.localizedDescription)
                if case APIError.conflict = error {
                    self.checklistAdvanceRequestID = nil
                    self.reload()
                } else {
                    self.renderChecklist()
                }
            }
        }
    }

    @objc private func openChapterList() {
        guard let payload else { return }
        let title = payload.plan?.pacing == "manual"
            ? "Set \(payload.checklist?.set ?? payload.plan?.day ?? 1)"
            : "Today’s reading"
        let sheet = ChoiceSheetViewController(title: title, choices: payload.readings.enumerated().map { (String($0.offset), "\($0.offset + 1).  \($0.element.reference)  ·  \($0.element.trackName ?? $0.element.listName)") }, selected: String(chapterIndex)) { [weak self] value in
            self?.showChapter(Int(value) ?? 0)
            self?.paintChrome()
        }
        present(sheet, animated: false)
    }

    @objc private func openAppearance() {
        present(AppearanceViewController(profile: profile) { [weak self] translation in
            guard let self else { return }
            if let translation {
                Task { @MainActor in
                    do { self.render(try await APIClient.shared.readings(translation: translation)) }
                    catch { self.showError(error) }
                }
            } else {
                self.refreshAppearance()
                self.paintChrome()
            }
        }, animated: false)
    }

    @objc private func openPlace() {
        guard let payload, let plan = payload.plan, plan.controls?.shiftDays ?? true else { return }
        present(PlaceViewController(payload: payload) { [weak self] next in
            self?.render(next)
            self?.paintChrome()
        }, animated: false)
    }

    @objc private func playAudio() {
        guard !audioMode, let readings = payload?.readings, let reading = readings[safe: chapterIndex], reading.audio != nil else { return }
        audioMode = true
        playerHeightConstraint.isActive = true
        audioTransition += 1
        let crossing = audioTransition
        stopAudioAnimation()
        audioPlayerView.configure(readings: readings, startingAt: chapterIndex)
        // Waking the media stack — a session activation and a fresh AVPlayer —
        // is the better part of a tenth of a second of blocked main thread, and
        // none of it is the reader's business. The screen goes up first and the
        // chapter starts a hop later, from the render server's point of view in
        // the same movement; a reader who has already turned back finds the
        // crossing has moved on and nothing starts.
        let started = chapterIndex
        DispatchQueue.main.async { [weak self] in
            guard let self, self.audioMode, self.audioTransition == crossing else { return }
            AudioPlayer.shared.play(readings, startingAt: started)
        }
        setDock(hidden: true)
        (parent as? AppContainerViewController)?.setChrome(collapsed: false)
        (parent as? AppContainerViewController)?.setChrome(scrolled: false)
        (parent as? AppContainerViewController)?.setReadingProgress(0)
        // Listening is a screen, not a document: nothing to bounce, nothing to
        // scroll, and no chrome to take away by dragging it.
        scroll.alwaysBounceVertical = false
        scroll.contentInset.bottom = 0
        headerRetracted = false
        dockRetracted = false
        let animated = Theme.motion
        // The same bargain as the way back: the reading stays on the screen as a
        // picture of itself while the listening screen rises through it, so the
        // panel is laid out and answering the finger in the turn of the run loop
        // the tap arrived in rather than a fade later.
        let ghost = animated ? scroll.snapshotView(afterScreenUpdates: false) : nil
        if let ghost {
            ghost.frame = scroll.frame
            ghost.isUserInteractionEnabled = false
            view.insertSubview(ghost, belowSubview: dock)
            audioGhost = ghost
        }
        readingContent.isHidden = true
        checklistContent.isHidden = true
        readingHeaderViews.forEach { $0.isHidden = true }
        readingContent.alpha = 1
        readingHeaderViews.forEach { $0.alpha = 1 }
        columnTopConstraint.constant = 0
        // The reading's tail is what a dock stands over. Listening has no
        // dock, and the leftover room was the 60pt of drag that let the
        // screen be pulled about.
        columnBottomConstraint.constant = 0
        audioPlayerView.isHidden = false
        view.layoutIfNeeded()
        scroll.setContentOffset(CGPoint(x: 0, y: -scroll.adjustedContentInset.top), animated: false)
        lastScrollY = 0
        guard animated else {
            audioPlayerView.alpha = 1
            audioPlayerView.transform = .identity
            return
        }
        audioPlayerView.alpha = 0
        audioPlayerView.transform = CGAffineTransform(translationX: 0, y: Self.audioRise)
        let rising = UIViewPropertyAnimator(duration: 0.28, timingParameters: Self.audioEase)
        rising.addAnimations {
            self.audioPlayerView.alpha = 1
            self.audioPlayerView.transform = .identity
            ghost?.alpha = 0
        }
        rising.addCompletion { _ in
            guard self.audioTransition == crossing else { return }
            self.clearAudioGhost()
        }
        audioAnimator = rising
        rising.startAnimation()
    }

    private func closeAudio() { exitAudio(animated: Theme.motion) }

    /// The way back is not a crossing the reader should have to wait out. The
    /// reading is put back in the same turn of the run loop as the tap — laid
    /// out, scrolled to its top, its dock returned — and the listening screen
    /// leaves over the top of it as a picture of itself. Fading the panel out
    /// first and only then laying the page back out spent the whole of that
    /// fade with nothing on the screen to read or to touch.
    private func exitAudio(animated: Bool) {
        guard audioMode else { return }
        audioMode = false
        playerHeightConstraint.isActive = false
        audioTransition += 1
        let crossing = audioTransition
        stopAudioAnimation()
        AudioPlayer.shared.stop()
        scroll.alwaysBounceVertical = true
        scroll.contentInset.bottom = Self.readingTail
        let ghost = animated ? audioPlayerView.snapshotView(afterScreenUpdates: false) : nil
        if let ghost {
            ghost.frame = view.convert(audioPlayerView.bounds, from: audioPlayerView)
            ghost.isUserInteractionEnabled = false
            view.insertSubview(ghost, belowSubview: dock)
            audioGhost = ghost
        }
        audioPlayerView.isHidden = true
        audioPlayerView.alpha = 1
        audioPlayerView.transform = .identity
        columnTopConstraint.constant = Self.columnTop
        columnBottomConstraint.constant = -Self.columnBottom
        readingContent.isHidden = false
        checklistContent.isHidden = true
        readingHeaderViews.forEach { $0.isHidden = false }
        view.layoutIfNeeded()
        setDockAvailable(!(payload?.readings.isEmpty ?? true))
        resetScroll()
        revealChrome()
        guard animated else {
            readingContent.alpha = 1
            readingHeaderViews.forEach { $0.alpha = 1 }
            return
        }
        readingContent.alpha = 0
        readingHeaderViews.forEach { $0.alpha = 0 }
        let returning = UIViewPropertyAnimator(duration: 0.22, timingParameters: Self.audioEase)
        returning.addAnimations {
            self.readingContent.alpha = 1
            self.readingHeaderViews.forEach { $0.alpha = 1 }
            ghost?.alpha = 0
            ghost?.transform = CGAffineTransform(translationX: 0, y: Self.audioRise)
        }
        returning.addCompletion { _ in
            guard self.audioTransition == crossing else { return }
            self.clearAudioGhost()
        }
        audioAnimator = returning
        returning.startAnimation()
    }

    /// A crossing that is still on screen when the next one starts: it hands
    /// the views over where they are rather than going on driving them.
    private func stopAudioAnimation() {
        if let animator = audioAnimator, animator.state == .active { animator.stopAnimation(true) }
        audioAnimator = nil
        // A stopped animator runs no completion, so the picture the last
        // crossing left over the page has to be taken away here.
        clearAudioGhost()
    }

    private func clearAudioGhost() {
        audioGhost?.removeFromSuperview()
        audioGhost = nil
    }

    private func openAudioChapterList() {
        guard let readings = payload?.readings else { return }
        let playable = readings.enumerated().filter { $0.element.audio != nil }
        let sheet = ChoiceSheetViewController(
            title: "Today’s chapters",
            choices: playable.map { (String($0.offset), "\($0.offset + 1).  \($0.element.reference)  ·  \($0.element.trackName ?? $0.element.listName)") },
            selected: String(AudioPlayer.shared.currentIndex)
        ) { [weak self] value in
            guard let self, let index = Int(value) else { return }
            self.audioPlayerView.configure(readings: readings, startingAt: index)
            AudioPlayer.shared.play(readings, startingAt: index)
        }
        present(sheet, animated: false)
    }

    @objc private func finishPlan() {
        guard let payload, let plan = payload.plan else { return }
        finishButton.isEnabled = false
        finishButton.setConfiguredTitle("Finishing…")
        let requestID = finishRequestID ?? UUID().uuidString.lowercased()
        finishRequestID = requestID
        Task { @MainActor in
            do {
                try await APIClient.shared.finishPlan(plan.id, revision: payload.planRevision, requestID: requestID)
                self.finishRequestID = nil
                self.reload()
            } catch {
                self.showError(error)
                self.finishButton.isEnabled = true
                self.finishButton.setConfiguredTitle("Finish this plan")
                if case APIError.conflict = error { self.reload() }
            }
        }
    }

    @objc private func refreshAppearance() {
        view.backgroundColor = Theme.paper
        scroll.backgroundColor = Theme.paper
        dock.backgroundColor = Theme.paper
        scripture.font = Theme.reading()
        repaint()
    }

    /// Everything whose colour or measure was baked at draw time, drawn again.
    private func repaint() {
        refreshLayerColors()
        if let noticeText { showNotice(noticeText) }
        guard let payload, !payload.readings.isEmpty else { return }
        updateDockWidth()
        renderChapter()
    }

    private func refreshLayerColors() {
        let rule = Theme.rule.resolvedColor(with: traitCollection).cgColor
        dock.layer.borderColor = rule
        themedBorders.forEach { $0.layer.borderColor = rule }
    }

    func scrollViewDidScroll(_ scrollView: UIScrollView) {
        // The listening screen is not a document being read through.
        guard !audioMode else { return }
        let y = max(0, scrollView.contentOffset.y + scrollView.adjustedContentInset.top)
        // One decision per event. The retract rule and the end-of-page reveal
        // used to be two rules answering the same frame, each starting its own
        // animation on the dock in the opposite direction.
        let travelled = y - lastScrollY
        var header = headerRetracted
        if travelled > Self.headerJitter, y > Self.headerHideAfter { header = true }
        else if travelled < -Self.headerJitter || y < Self.headerAlwaysShowAbove { header = false }
        var dock = dockRetracted
        if travelled > Self.dockJitter, y > Self.dockHideAfter { dock = true }
        else if travelled < -Self.dockJitter || y < Self.dockAlwaysShowAbove { dock = false }
        lastScrollY = y
        headerRetracted = header
        dockRetracted = dock
        paintChrome()
    }

    /// Everything the chrome reads off the scroll position — the bar, the
    /// header's tab row and its hairline, the dock's end-of-page reveal. The
    /// scroll is one caller; a chapter turned from a sheet, a face changed, a
    /// re-layout are the others (chrome.ts's onPageUnpinned).
    private func paintChrome() {
        guard isViewLoaded, !audioMode else { return }
        let y = max(0, scroll.contentOffset.y + scroll.adjustedContentInset.top)
        let maximum = max(0, scroll.contentSize.height + scroll.adjustedContentInset.top + scroll.adjustedContentInset.bottom - scroll.bounds.height)
        let container = parent as? AppContainerViewController
        container?.setReadingProgress(maximum > 0 ? y / maximum : 0)
        // The dock is given back the last screen of the page, where the room for
        // it is already being held. The tab row is not: there is nothing under
        // the header that needs it, and the reading keeps the screen.
        setDock(hidden: dockRetracted && maximum - y > Self.endReveal)
        container?.setChrome(collapsed: headerRetracted)
        container?.setChrome(scrolled: y > 2)
    }

    private func revealChrome() {
        headerRetracted = false
        dockRetracted = false
        setDock(hidden: false)
        let container = parent as? AppContainerViewController
        container?.setChrome(collapsed: false)
        container?.setChrome(scrolled: false)
    }

    /// Whether there is a dock to show at all — a day with no readings, or the
    /// listening screen, has none. Separate from the scroll's hide, so coming
    /// back does not have to guess which state the dock was left in.
    private func setDockAvailable(_ available: Bool) {
        guard dockAvailable != available else { return }
        dockAvailable = available
        dock.isUserInteractionEnabled = available
        dock.accessibilityElementsHidden = !available
        let live = Theme.motion && view.window != nil
        guard available else {
            // A day with nothing to turn through takes its dock away quietly.
            guard live else { dock.isHidden = true; dock.alpha = 1; return }
            UIView.animate(withDuration: 0.2, delay: 0, options: [.beginFromCurrentState, .curveEaseIn]) {
                self.dock.alpha = 0
            } completion: { _ in
                guard !self.dockAvailable else { return }
                self.dock.isHidden = true
                self.dock.alpha = 1
            }
            return
        }
        dockHidden = false
        dock.transform = .identity
        dock.isHidden = false
        guard live else { dock.alpha = 1; return }
        dock.alpha = 0
        UIView.animate(withDuration: 0.26, delay: 0, options: [.beginFromCurrentState, .curveEaseOut]) {
            self.dock.alpha = 1
        }
    }

    private func setDock(hidden: Bool) {
        guard dockAvailable, hidden != dockHidden else { return }
        dockHidden = hidden
        dock.isUserInteractionEnabled = !hidden
        dock.accessibilityElementsHidden = hidden
        let changes = {
            self.dock.transform = hidden ? CGAffineTransform(translationX: 0, y: 88) : .identity
            self.dock.alpha = hidden ? 0 : 1
        }
        guard Theme.motion else { changes(); return }
        UIView.animate(withDuration: 0.3, delay: 0, options: [.beginFromCurrentState, .curveEaseOut], animations: changes)
    }
}

/// A control the eye is allowed to see as small and the finger is not: the
/// pill stays 34pt tall and answers to a 44pt touch.
private final class TouchTargetButton: UIButton {
    var minimumTouchSize = CGSize(width: 44, height: 44)

    override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
        let dx = min(0, bounds.width - minimumTouchSize.width) / 2
        let dy = min(0, bounds.height - minimumTouchSize.height) / 2
        return bounds.insetBy(dx: dx, dy: dy).contains(point)
    }
}

/// The same bargain, for a control that is not a button: the day caption is
/// small type and a 44pt target.
private final class TouchTargetControl: UIControl {
    var minimumTouchSize = CGSize(width: 44, height: 44)

    override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
        let dx = min(0, bounds.width - minimumTouchSize.width) / 2
        let dy = min(0, bounds.height - minimumTouchSize.height) / 2
        return bounds.insetBy(dx: dx, dy: dy).contains(point)
    }
}

private final class ChecklistRow: UIView {
    var onCheck: (() -> Void)?
    var onRead: (() -> Void)?
    let checkButton = UIButton(type: .system)

    init(reading: Reading, checked: Bool) {
        super.init(frame: .zero)
        checkButton.setImage(UIImage(systemName: checked ? "checkmark.circle.fill" : "circle"), for: .normal)
        checkButton.setPreferredSymbolConfiguration(UIImage.SymbolConfiguration(pointSize: 22, weight: .regular), forImageIn: .normal)
        checkButton.tintColor = checked ? Theme.ink : Theme.muted
        checkButton.accessibilityLabel = "\(checked ? "Mark unread" : "Mark read"): \(reading.reference)"
        checkButton.accessibilityValue = checked ? "Read" : "Unread"
        checkButton.addAction(UIAction { [weak self] _ in self?.onCheck?() }, for: .touchUpInside)
        checkButton.widthAnchor.constraint(equalToConstant: 52).isActive = true

        let read = UIButton(type: .system)
        var configuration = UIButton.Configuration.plain()
        configuration.titleAlignment = .leading
        configuration.contentInsets = NSDirectionalEdgeInsets(top: 9, leading: 16, bottom: 9, trailing: 12)
        var titleAttributes = AttributeContainer()
        titleAttributes.font = Theme.ui(16, weight: .medium)
        titleAttributes.foregroundColor = checked ? Theme.muted : Theme.ink
        if checked { titleAttributes.strikethroughStyle = .single }
        configuration.attributedTitle = AttributedString(reading.reference, attributes: titleAttributes)
        var subtitleAttributes = AttributeContainer()
        subtitleAttributes.font = Theme.ui(12)
        subtitleAttributes.foregroundColor = Theme.muted
        configuration.attributedSubtitle = AttributedString(reading.trackName ?? reading.listName, attributes: subtitleAttributes)
        read.configuration = configuration
        read.contentHorizontalAlignment = .leading
        read.accessibilityLabel = "Read \(reading.reference)"
        read.addAction(UIAction { [weak self] _ in self?.onRead?() }, for: .touchUpInside)

        let divider = UIView()
        divider.backgroundColor = Theme.hair
        divider.widthAnchor.constraint(equalToConstant: 1 / UIScreen.main.scale).isActive = true
        let row = UIStackView.horizontal([checkButton, divider, read], spacing: 0)
        row.alignment = .fill
        addSubview(row)
        row.pin(to: self)
        heightAnchor.constraint(greaterThanOrEqualToConstant: 66).isActive = true
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }
}

private final class ChecklistPacingSheet: SheetViewController {
    private let actionButton: ActionButton
    private let message = UILabel.label(font: Theme.ui(13), color: Theme.muted, lines: 0)
    private let onConflict: @MainActor () -> Void
    private let operation: @MainActor () async throws -> Void

    init(
        title: String,
        copy: String,
        action: String,
        cancel: String,
        onConflict: @escaping @MainActor () -> Void,
        operation: @escaping @MainActor () async throws -> Void
    ) {
        self.actionButton = ActionButton(action)
        self.onConflict = onConflict
        self.operation = operation
        super.init(title: title)
        let explanation = UILabel.label(copy, font: Theme.ui(15), color: Theme.muted, lines: 0)
        contentStack.addArrangedSubview(explanation)
        footer.addArrangedSubview(message)
        footer.addArrangedSubview(actionButton)
        let cancelButton = UIButton(type: .system)
        cancelButton.setTitle(cancel, for: .normal)
        cancelButton.setTitleColor(Theme.muted, for: .normal)
        cancelButton.titleLabel?.font = Theme.ui(14)
        cancelButton.heightAnchor.constraint(greaterThanOrEqualToConstant: 44).isActive = true
        cancelButton.addAction(UIAction { [weak self] _ in self?.close() }, for: .touchUpInside)
        footer.addArrangedSubview(cancelButton)
        actionButton.addAction(UIAction { [weak self] _ in self?.commit() }, for: .touchUpInside)
    }

    private func commit() {
        actionButton.isEnabled = false
        actionButton.setConfiguredTitle("Saving…")
        message.setText("")
        Task { @MainActor [weak self] in
            guard let self else { return }
            do {
                try await operation()
                close()
            } catch {
                if case APIError.conflict = error {
                    close()
                    onConflict()
                    return
                }
                message.setText(error.localizedDescription)
                actionButton.isEnabled = true
                actionButton.setConfiguredTitle("Try again")
            }
        }
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }
}

private extension Collection {
    subscript(safe index: Index) -> Element? { indices.contains(index) ? self[index] : nil }
}
