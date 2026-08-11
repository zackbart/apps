import UIKit

final class ReadingViewController: UIViewController, UIScrollViewDelegate {
    // The scroll rules are the web's, to the pixel (src/client/chrome.ts): the
    // chrome only leaves after the reader has really committed to going down,
    // it always comes back near the top, jitter is ignored, and the last screen
    // keeps the dock because the room is already being held for it.
    private static let hideAfter: CGFloat = 140
    private static let alwaysShowAbove: CGFloat = 80
    private static let jitter: CGFloat = 6
    private static let endReveal: CGFloat = 24
    /// The rise the listening screen enters on — cubic-bezier(.2,.9,.3,1).
    private static let audioEase = UICubicTimingParameters(
        controlPoint1: CGPoint(x: 0.2, y: 0.9),
        controlPoint2: CGPoint(x: 0.3, y: 1)
    )
    private static let audioRise: CGFloat = 10
    private static let columnTop: CGFloat = 4
    private static let columnBottom: CGFloat = 60

    private let scroll = UIScrollView()
    private let column = UIStackView.vertical(spacing: 0)
    private let placeControl = UIControl()
    private let dateLabel = UILabel.label(font: Theme.ui(11), color: Theme.faint)
    private let dateChevron = UIImageView()
    private let planName = UILabel.label("Loading plan…", font: Theme.ui(13))
    private let planPlace = UILabel.label(font: Theme.ui(12), color: Theme.faint)
    private let ledgerRule = UIView()
    private let ledgerFill = UIView()
    private var ledgerFillWidth: NSLayoutConstraint!
    private let reference = UILabel.label("Today’s reading", font: Theme.ui(22, weight: .semibold), lines: 0)
    private let listen = TouchTargetButton()
    private let chapterMeta = UILabel.label("Loading today’s reading…", font: Theme.ui(13), color: Theme.faint, lines: 0)
    private let scripture = UILabel.label(font: Theme.reading(), lines: 0)
    private let colophon = UILabel.label(font: Theme.ui(11), color: Theme.faint, lines: 0)
    private let finishButton = ActionButton("Finish this plan")
    private let readingContent = UIStackView.vertical(spacing: 0)
    private let audioPlayerView = AudioPlayerView()
    private var readingHeaderViews: [UIView] = []
    private var columnTopConstraint: NSLayoutConstraint!
    private var columnBottomConstraint: NSLayoutConstraint!
    private let emptyState = UIStackView.vertical(spacing: 14)
    private let dock = UIView()
    private let previous = UIButton(type: .system)
    private let nextButton = UIButton(type: .system)
    private let dockReference = UIButton(type: .system)
    private let appearance = UIButton(type: .system)
    private var dockReferenceWidth: NSLayoutConstraint!
    private let turnFeedback = UISelectionFeedbackGenerator()
    /// Layers whose colour is a snapshot rather than a dynamic UIColor, so the
    /// surface has to be painted onto them by hand when it changes.
    private var themedBorders: [UIView] = []
    private var payload: ReadingsPayload?
    private var profile: BootstrapProfile?
    private var chapterIndex = 0
    private var renderedDate: String?
    private var planFraction: CGFloat = 0
    private var loadTask: Task<Void, Never>?
    private var finishRequestID: String?
    private var lastScrollY: CGFloat = 0
    private var chromeHidden = false
    private var dockHidden = false
    private var dockAvailable = false
    private var audioMode = false
    private var playerHeightConstraint: NSLayoutConstraint!
    /// Which crossing between reading and listening is the current one. A tap
    /// that arrives mid-animation starts its own, and the one it interrupted
    /// must not finish its half of the swap on top of it.
    private var audioTransition = 0
    private var audioAnimator: UIViewPropertyAnimator?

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
    }

    private func configure() {
        view.backgroundColor = Theme.paper
        scroll.delegate = self
        scroll.alwaysBounceVertical = true
        scroll.contentInset.bottom = 100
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
        let ledger = UIStackView.horizontal([planName, UIView(), planPlace])
        ledger.alignment = .center
        readingHeaderViews.append(ledger)
        column.addArrangedSubview(ledger)
        column.setCustomSpacing(16, after: ledger)
        ledgerRule.backgroundColor = Theme.rule
        readingHeaderViews.append(ledgerRule)
        ledgerRule.heightAnchor.constraint(equalToConstant: 1 / UIScreen.main.scale).isActive = true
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
        column.setCustomSpacing(26, after: column.arrangedSubviews.last!)

        configureListen()
        let listenRow = UIStackView.horizontal([reference, UIView(), listen], spacing: 14)
        listenRow.alignment = .center
        listen.setContentCompressionResistancePriority(.required, for: .horizontal)
        readingContent.addArrangedSubview(listenRow)
        readingContent.setCustomSpacing(6, after: listenRow)
        readingContent.addArrangedSubview(chapterMeta)
        readingContent.setCustomSpacing(22, after: chapterMeta)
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

        audioPlayerView.isHidden = true
        column.addArrangedSubview(audioPlayerView)
        // Active only while listening: kept on while the player is hidden, this
        // link plus the player's internal minimums lets the engine shrink the
        // scroll frame instead of the player.
        playerHeightConstraint = audioPlayerView.heightAnchor.constraint(
            greaterThanOrEqualTo: scroll.frameLayoutGuide.heightAnchor,
            constant: -22
        )
        audioPlayerView.onClose = { [weak self] in self?.closeAudio() }
        audioPlayerView.onChooseChapter = { [weak self] in self?.openAudioChapterList() }
        emptyState.alignment = .fill
        emptyState.isHidden = true
        column.addArrangedSubview(emptyState)

        configureDock()
    }

    /// The whole top line is the way to another day. As a bare date it was a
    /// 15pt target in the corner of the screen; the caption, the date and the
    /// chevron are one control now, and the control is 44pt tall.
    private func configurePlace() {
        let todayCaption = UILabel.label("TODAY", font: Theme.ui(11), color: Theme.faint)
        todayCaption.letterSpacing(0.12)
        dateChevron.image = UIImage(systemName: "chevron.down", withConfiguration: UIImage.SymbolConfiguration(pointSize: 9, weight: .semibold))
        dateChevron.tintColor = Theme.faint
        dateChevron.contentMode = .center
        dateChevron.setContentHuggingPriority(.required, for: .horizontal)
        dateChevron.setContentCompressionResistancePriority(.required, for: .horizontal)
        let row = UIStackView.horizontal([todayCaption, UIView(), dateLabel, dateChevron], spacing: 5)
        row.alignment = .center
        row.isUserInteractionEnabled = false
        placeControl.addSubview(row)
        row.pin(to: placeControl)
        placeControl.heightAnchor.constraint(greaterThanOrEqualToConstant: 44).isActive = true
        placeControl.addTarget(self, action: #selector(openPlace), for: .touchUpInside)
        placeControl.isAccessibilityElement = true
        placeControl.accessibilityTraits = .button
        placeControl.accessibilityLabel = "Today"
        readingHeaderViews.append(placeControl)
        column.addArrangedSubview(placeControl)
        column.setCustomSpacing(6, after: placeControl)
    }

    private func configureListen() {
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

    private func configureDock() {
        dock.backgroundColor = Theme.paper
        dock.layer.cornerRadius = 26
        dock.layer.cornerCurve = .continuous
        dock.layer.borderWidth = 1 / UIScreen.main.scale
        dock.layer.borderColor = Theme.rule.resolvedColor(with: traitCollection).cgColor
        dock.layer.shadowColor = UIColor.black.cgColor
        dock.layer.shadowOpacity = 0.08
        dock.layer.shadowRadius = 16
        dock.layer.shadowOffset = CGSize(width: 0, height: 5)
        view.addSubview(dock)
        dock.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            dock.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            dock.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor, constant: -10),
            dock.heightAnchor.constraint(equalToConstant: 52),
        ])
        previous.setTitle("←", for: .normal)
        nextButton.setTitle("→", for: .normal)
        appearance.setTitle("Aa", for: .normal)
        for button in [previous, nextButton, dockReference, appearance] {
            button.setTitleColor(Theme.ink, for: .normal)
            button.setTitleColor(Theme.hair, for: .disabled)
            button.titleLabel?.font = Theme.ui(button === dockReference ? 12 : 17)
        }
        previous.accessibilityLabel = "Previous chapter"
        nextButton.accessibilityLabel = "Next chapter"
        appearance.accessibilityLabel = "Type and surface"
        previous.addTarget(self, action: #selector(previousChapter), for: .touchUpInside)
        nextButton.addTarget(self, action: #selector(nextChapter), for: .touchUpInside)
        dockReference.addTarget(self, action: #selector(openChapterList), for: .touchUpInside)
        appearance.addTarget(self, action: #selector(openAppearance), for: .touchUpInside)
        previous.widthAnchor.constraint(equalToConstant: 44).isActive = true
        nextButton.widthAnchor.constraint(equalToConstant: 44).isActive = true
        appearance.widthAnchor.constraint(equalToConstant: 44).isActive = true
        // The middle is reserved for the day's longest reference rather than a
        // hard number: a fixed 222 cut "1 Corinthians 13" down to nothing, and
        // a middle sized to whatever it happens to say walks both arrows
        // outward by half the difference every time the page turns.
        dockReferenceWidth = dockReference.widthAnchor.constraint(equalToConstant: 120)
        dockReferenceWidth.isActive = true
        dockReference.titleLabel?.numberOfLines = 1
        dockReference.titleLabel?.lineBreakMode = .byTruncatingTail
        let divider = UIView(); divider.backgroundColor = Theme.rule
        divider.translatesAutoresizingMaskIntoConstraints = false
        divider.widthAnchor.constraint(equalToConstant: 1 / UIScreen.main.scale).isActive = true
        let row = UIStackView.horizontal([previous, dockReference, nextButton, divider, appearance])
        row.distribution = .fill
        dock.addSubview(row)
        row.pin(to: dock, insets: UIEdgeInsets(top: 0, left: 10, bottom: 0, right: 10))
        dock.isHidden = true
    }

    func reload() {
        loadTask?.cancel()
        reference.text = "Today’s reading"
        chapterMeta.text = "Loading today’s reading…"
        scripture.text = nil
        listen.isEnabled = false
        loadTask = Task { @MainActor in
            do {
                let bootstrap = try await APIClient.shared.bootstrap()
                try Task.checkCancellation()
                profile = bootstrap.profile
                UserDefaults.standard.set(bootstrap.profile.fontPreference.rawValue, forKey: "readingFont")
                render(bootstrap.readingsPayload)
                if shouldShowOnboarding(bootstrap.profile), viewIfLoaded?.window != nil, presentedViewController == nil {
                    try? await APIClient.shared.saveOnboarding("seen")
                    present(OnboardingViewController(bootstrap: bootstrap) { [weak self] in self?.reload() }, animated: false)
                }
            } catch {
                if error is CancellationError { return }
                chapterMeta.text = "Today’s reading could not be loaded. Check your connection and try again."
            }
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
        if renderedDate != payload.date { chapterIndex = 0 }
        renderedDate = payload.date
        self.payload = payload
        chapterIndex = min(max(0, chapterIndex), max(0, payload.readings.count - 1))
        dateLabel.text = payload.dateLabel.uppercased()
        let canPlace = payload.plan != nil && (payload.plan?.controls?.shiftDays ?? true)
        placeControl.isEnabled = canPlace
        dateChevron.isHidden = !canPlace
        placeControl.accessibilityLabel = canPlace ? "Today, \(payload.dateLabel). Change the day." : "Today, \(payload.dateLabel)"
        if let plan = payload.plan {
            planName.text = plan.name
            planPlace.text = plan.kind == "finite" ? "Day \(plan.day) · \(plan.totalDays ?? plan.day)" : "Day \(plan.day) · cycling"
            planFraction = plan.kind == "finite" ? min(1, CGFloat(plan.day) / CGFloat(max(1, plan.totalDays ?? plan.day))) : 0
        } else {
            planName.text = "Reading plan"
            planPlace.text = nil
            planFraction = 0
        }
        updateLedger()
        if payload.readings.isEmpty {
            exitAudio(animated: false)
            renderEmpty(payload)
            setDockAvailable(false)
            return
        }
        emptyState.isHidden = true
        readingContent.isHidden = audioMode
        setDockAvailable(true)
        updateDockWidth()
        renderChapter()
        guard !audioMode else { return }
        resetScroll()
        revealChrome()
    }

    private func updateLedger() {
        ledgerFillWidth.constant = max(0, view.bounds.width - 44) * planFraction
    }

    private func renderChapter() {
        guard let payload, payload.readings.indices.contains(chapterIndex) else {
            reference.text = payload?.finale == nil ? "Choose a reading plan" : "Plan complete"
            chapterMeta.text = "Open About to choose what you’ll read next."
            scripture.text = nil
            setDockAvailable(false)
            return
        }
        let chapter = payload.readings[chapterIndex]
        reference.text = chapter.reference
        let track = chapter.trackName ?? chapter.listName
        chapterMeta.text = "Chapter \(chapterIndex + 1) of \(payload.readings.count) · \(track) · \(payload.translation.name)"
        scripture.attributedText = attributedVerses(chapter.verses)
        let planCredit: String
        if let plan = payload.plan, let attribution = plan.attribution {
            planCredit = "\n\n\(plan.name) · \(attribution)."
        } else { planCredit = "" }
        colophon.text = "Scripture from the \(payload.translation.name). \(payload.translation.note)\(planCredit)"
        dockReference.setAttributedTitle(dockTitle(chapter, at: chapterIndex, of: payload.readings.count), for: .normal)
        dockReference.accessibilityLabel = "\(chapter.reference), chapter \(chapterIndex + 1) of \(payload.readings.count). Choose a chapter."
        previous.isEnabled = chapterIndex > 0
        nextButton.isEnabled = chapterIndex + 1 < payload.readings.count
        listen.isHidden = chapter.audio == nil
        listen.isEnabled = chapter.audio != nil
        finishButton.isHidden = !(payload.plan?.isFinalDay == true && chapterIndex == payload.readings.count - 1)
    }

    private func showChapter(_ index: Int) {
        chapterIndex = index
        renderChapter()
        resetScroll()
        revealChrome()
    }

    private func resetScroll() {
        scroll.setContentOffset(CGPoint(x: 0, y: -scroll.adjustedContentInset.top), animated: false)
        lastScrollY = 0
        (parent as? AppContainerViewController)?.setReadingProgress(0)
    }

    private func renderEmpty(_ payload: ReadingsPayload) {
        readingContent.isHidden = true
        audioPlayerView.isHidden = true
        emptyState.isHidden = false
        emptyState.arrangedSubviews.forEach { $0.removeFromSuperview() }
        themedBorders.removeAll()
        let title: String
        let copy: String
        if let finale = payload.finale {
            let mark = UILabel.label("✓", font: Theme.reading())
            mark.textAlignment = .center
            mark.layer.borderWidth = 1 / UIScreen.main.scale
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
            stats.layer.borderWidth = 1 / UIScreen.main.scale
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
        let result = NSMutableAttributedString()
        for (index, verse) in verses.enumerated() {
            if index > 0 { result.append(NSAttributedString(string: " ", attributes: [.font: font])) }
            // Apparatus, not text: the interface face, small, faint and raised.
            // The raise costs nothing now the line height is fixed.
            result.append(NSAttributedString(string: "\(verse.verse)\u{202F}", attributes: [
                .font: Theme.ui(9), .foregroundColor: Theme.faint, .baselineOffset: 4,
            ]))
            result.append(NSAttributedString(string: verse.text, attributes: [
                .font: font, .foregroundColor: Theme.ink,
            ]))
        }
        result.addAttribute(.paragraphStyle, value: paragraph, range: NSRange(location: 0, length: result.length))
        return result
    }

    private func dockTitle(_ chapter: Reading, at index: Int, of total: Int) -> NSAttributedString {
        let title = NSMutableAttributedString(string: chapter.reference, attributes: [.font: Theme.ui(14), .foregroundColor: Theme.ink])
        title.append(NSAttributedString(string: "   \(index + 1)/\(total)", attributes: [.font: Theme.ui(12), .foregroundColor: Theme.faint]))
        return title
    }

    /// The dock's middle is measured once a day, against the longest thing the
    /// day can say, so the dock holds still while the reader pages through it —
    /// and gives, rather than pushing the arrows off a narrow screen.
    private func updateDockWidth() {
        guard let payload, !payload.readings.isEmpty else { return }
        let widest = payload.readings.enumerated().reduce(CGFloat(0)) { widest, item in
            max(widest, dockTitle(item.element, at: item.offset, of: payload.readings.count).size().width)
        }
        let fixed: CGFloat = 20 + 44 * 3 + 1 / UIScreen.main.scale
        let room = max(120, view.bounds.width - 24 - fixed)
        dockReferenceWidth.constant = min(room, (widest + 24).rounded(.up))
    }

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

    @objc private func openChapterList() {
        guard let readings = payload?.readings else { return }
        let sheet = ChoiceSheetViewController(title: "Today’s reading", choices: readings.enumerated().map { (String($0.offset), "\($0.offset + 1).  \($0.element.reference)  ·  \($0.element.trackName ?? $0.element.listName)") }, selected: String(chapterIndex)) { [weak self] value in
            self?.showChapter(Int(value) ?? 0)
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
            } else { self.refreshAppearance() }
        }, animated: false)
    }

    @objc private func openPlace() {
        guard let payload, let plan = payload.plan, plan.controls?.shiftDays ?? true else { return }
        present(PlaceViewController(payload: payload) { [weak self] next in self?.render(next) }, animated: false)
    }

    @objc private func playAudio() {
        guard !audioMode, let readings = payload?.readings, let reading = readings[safe: chapterIndex], reading.audio != nil else { return }
        audioMode = true
        playerHeightConstraint.isActive = true
        audioTransition += 1
        let crossing = audioTransition
        stopAudioAnimation()
        audioPlayerView.configure(readings: readings, startingAt: chapterIndex)
        AudioPlayer.shared.play(readings, startingAt: chapterIndex)
        setDock(hidden: true)
        (parent as? AppContainerViewController)?.setChrome(hidden: false, scrolled: false)
        (parent as? AppContainerViewController)?.setReadingProgress(0)
        // Listening is a screen, not a document: nothing to bounce, nothing to
        // scroll, and no chrome to take away by dragging it.
        scroll.alwaysBounceVertical = false
        scroll.contentInset.bottom = 0
        chromeHidden = false
        let swap = {
            self.readingContent.isHidden = true
            self.readingHeaderViews.forEach { $0.isHidden = true }
            self.readingContent.alpha = 1
            self.readingHeaderViews.forEach { $0.alpha = 1 }
            self.columnTopConstraint.constant = 0
            // The reading's tail is what a dock stands over. Listening has no
            // dock, and the leftover room was the 60pt of drag that let the
            // screen be pulled about.
            self.columnBottomConstraint.constant = 0
            self.audioPlayerView.isHidden = false
            self.view.layoutIfNeeded()
            self.scroll.setContentOffset(CGPoint(x: 0, y: -self.scroll.adjustedContentInset.top), animated: false)
            self.lastScrollY = 0
        }
        guard Theme.motion else {
            swap()
            audioPlayerView.alpha = 1
            audioPlayerView.transform = .identity
            return
        }
        let leaving = UIViewPropertyAnimator(duration: 0.15, curve: .easeIn) {
            self.readingContent.alpha = 0
            self.readingHeaderViews.forEach { $0.alpha = 0 }
        }
        leaving.addCompletion { _ in
            guard self.audioTransition == crossing else { return }
            swap()
            self.audioPlayerView.alpha = 0
            self.audioPlayerView.transform = CGAffineTransform(translationX: 0, y: Self.audioRise)
            let rising = UIViewPropertyAnimator(duration: 0.38, timingParameters: Self.audioEase)
            rising.addAnimations {
                self.audioPlayerView.alpha = 1
                self.audioPlayerView.transform = .identity
            }
            self.audioAnimator = rising
            rising.startAnimation()
        }
        audioAnimator = leaving
        leaving.startAnimation()
    }

    private func closeAudio() { exitAudio(animated: Theme.motion) }

    private func exitAudio(animated: Bool) {
        guard audioMode else { return }
        audioMode = false
        playerHeightConstraint.isActive = false
        audioTransition += 1
        let crossing = audioTransition
        stopAudioAnimation()
        AudioPlayer.shared.stop()
        scroll.alwaysBounceVertical = true
        scroll.contentInset.bottom = 100
        let swap = {
            self.audioPlayerView.isHidden = true
            self.audioPlayerView.alpha = 1
            self.audioPlayerView.transform = .identity
            self.columnTopConstraint.constant = Self.columnTop
            self.columnBottomConstraint.constant = -Self.columnBottom
            self.readingContent.isHidden = false
            self.readingHeaderViews.forEach { $0.isHidden = false }
            self.view.layoutIfNeeded()
            self.setDockAvailable(!(self.payload?.readings.isEmpty ?? true))
            self.resetScroll()
            self.revealChrome()
        }
        guard animated else {
            readingContent.alpha = 1
            readingHeaderViews.forEach { $0.alpha = 1 }
            swap()
            return
        }
        let leaving = UIViewPropertyAnimator(duration: 0.18, curve: .easeIn) {
            self.audioPlayerView.alpha = 0
            self.audioPlayerView.transform = CGAffineTransform(translationX: 0, y: Self.audioRise)
        }
        leaving.addCompletion { _ in
            guard self.audioTransition == crossing else { return }
            self.readingContent.alpha = 0
            self.readingHeaderViews.forEach { $0.alpha = 0 }
            swap()
            let returning = UIViewPropertyAnimator(duration: 0.28, timingParameters: Self.audioEase)
            returning.addAnimations {
                self.readingContent.alpha = 1
                self.readingHeaderViews.forEach { $0.alpha = 1 }
            }
            self.audioAnimator = returning
            returning.startAnimation()
        }
        audioAnimator = leaving
        leaving.startAnimation()
    }

    /// A crossing that is still on screen when the next one starts: it hands
    /// the views over where they are rather than going on driving them.
    private func stopAudioAnimation() {
        if let animator = audioAnimator, animator.state == .active { animator.stopAnimation(true) }
        audioAnimator = nil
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
        finishButton.configuration?.title = "Finishing…"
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
                self.finishButton.configuration?.title = "Finish this plan"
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
        let maximum = max(0, scrollView.contentSize.height + scrollView.adjustedContentInset.top + scrollView.adjustedContentInset.bottom - scrollView.bounds.height)
        let container = parent as? AppContainerViewController
        container?.setReadingProgress(maximum > 0 ? y / maximum : 0)
        // One decision per event. The hide rule and the end-of-page reveal used
        // to be two rules answering the same frame, each starting its own
        // animation on the dock in the opposite direction.
        var hidden = chromeHidden
        if y > lastScrollY + Self.jitter, y > Self.hideAfter { hidden = true }
        else if y < lastScrollY - Self.jitter || y < Self.alwaysShowAbove { hidden = false }
        lastScrollY = y
        chromeHidden = hidden
        setDock(hidden: hidden && maximum - y > Self.endReveal)
        container?.setChrome(hidden: hidden, scrolled: y > 2)
    }

    private func revealChrome() {
        chromeHidden = false
        setDock(hidden: false)
        (parent as? AppContainerViewController)?.setChrome(hidden: false, scrolled: false)
    }

    /// Whether there is a dock to show at all — a day with no readings, or the
    /// listening screen, has none. Separate from the scroll's hide, so coming
    /// back does not have to guess which state the dock was left in.
    private func setDockAvailable(_ available: Bool) {
        guard dockAvailable != available else { return }
        dockAvailable = available
        dock.isHidden = !available
        guard available else { return }
        dockHidden = false
        dock.transform = .identity
        dock.alpha = 1
        dock.isUserInteractionEnabled = true
        dock.accessibilityElementsHidden = false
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

private extension Collection {
    subscript(safe index: Index) -> Element? { indices.contains(index) ? self[index] : nil }
}
