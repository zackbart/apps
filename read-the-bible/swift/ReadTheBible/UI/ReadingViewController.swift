import UIKit

final class ReadingViewController: UIViewController, UIScrollViewDelegate {
    private let scroll = UIScrollView()
    private let column = UIStackView.vertical(spacing: 0)
    private let dateButton = UIButton(type: .system)
    private let planName = UILabel.label("Loading plan…", font: Theme.ui(13))
    private let planPlace = UILabel.label(font: Theme.ui(12), color: Theme.faint)
    private let ledgerRule = UIView()
    private let ledgerFill = UIView()
    private var ledgerFillWidth: NSLayoutConstraint!
    private let reference = UILabel.label("Today’s reading", font: Theme.ui(22, weight: .semibold), lines: 0)
    private let listen = UIButton(type: .system)
    private let chapterMeta = UILabel.label("Loading today’s reading…", font: Theme.ui(13), color: Theme.faint, lines: 0)
    private let scripture = UILabel.label(font: Theme.reading(), lines: 0)
    private let colophon = UILabel.label(font: Theme.ui(11), color: Theme.faint, lines: 0)
    private let finishButton = ActionButton("Finish this plan")
    private let readingContent = UIStackView.vertical(spacing: 0)
    private let audioPlayerView = AudioPlayerView()
    private var readingHeaderViews: [UIView] = []
    private var columnTopConstraint: NSLayoutConstraint!
    private let emptyState = UIStackView.vertical(spacing: 14)
    private let dock = UIView()
    private let previous = UIButton(type: .system)
    private let nextButton = UIButton(type: .system)
    private let dockReference = UIButton(type: .system)
    private let appearance = UIButton(type: .system)
    private var payload: ReadingsPayload?
    private var profile: BootstrapProfile?
    private var chapterIndex = 0
    private var loadTask: Task<Void, Never>?
    private var finishRequestID: String?
    private var lastScrollY: CGFloat = 0
    private var chromeHidden = false

    override func viewDidLoad() {
        super.viewDidLoad()
        configure()
        reload()
        NotificationCenter.default.addObserver(self, selector: #selector(refreshAppearance), name: .readingPreferencesChanged, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(refreshAppearance), name: .themeChanged, object: nil)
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
        columnTopConstraint = column.topAnchor.constraint(equalTo: scroll.contentLayoutGuide.topAnchor, constant: 20)
        NSLayoutConstraint.activate([
            columnTopConstraint,
            column.leadingAnchor.constraint(equalTo: scroll.frameLayoutGuide.leadingAnchor, constant: 22),
            column.trailingAnchor.constraint(equalTo: scroll.frameLayoutGuide.trailingAnchor, constant: -22),
            column.bottomAnchor.constraint(equalTo: scroll.contentLayoutGuide.bottomAnchor, constant: -60),
        ])

        let todayCaption = UILabel.label("TODAY", font: Theme.ui(11), color: Theme.faint)
        todayCaption.letterSpacing(0.12)
        dateButton.setTitleColor(Theme.faint, for: .normal)
        dateButton.titleLabel?.font = Theme.ui(11)
        dateButton.contentHorizontalAlignment = .right
        dateButton.addTarget(self, action: #selector(openPlace), for: .touchUpInside)
        let top = UIStackView.horizontal([todayCaption, UIView(), dateButton])
        top.alignment = .center
        readingHeaderViews.append(top)
        column.addArrangedSubview(top)
        column.setCustomSpacing(17, after: top)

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

        listen.configuration = .plain()
        listen.configuration?.title = "▶  Listen"
        listen.accessibilityLabel = "Listen"
        listen.configuration?.baseForegroundColor = Theme.ink
        listen.configuration?.background.strokeColor = Theme.rule
        listen.configuration?.background.strokeWidth = 1
        listen.configuration?.background.cornerRadius = 17
        listen.titleLabel?.font = Theme.ui(12)
        listen.heightAnchor.constraint(equalToConstant: 34).isActive = true
        let listenRow = UIStackView.horizontal([reference, UIView(), listen], spacing: 14)
        listenRow.alignment = .center
        listen.setContentCompressionResistancePriority(.required, for: .horizontal)
        listen.addTarget(self, action: #selector(playAudio), for: .touchUpInside)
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
        audioPlayerView.heightAnchor.constraint(
            greaterThanOrEqualTo: scroll.frameLayoutGuide.heightAnchor,
            constant: -22
        ).isActive = true
        audioPlayerView.onClose = { [weak self] in self?.closeAudio() }
        audioPlayerView.onChooseChapter = { [weak self] in self?.openAudioChapterList() }
        emptyState.alignment = .fill
        emptyState.isHidden = true
        column.addArrangedSubview(emptyState)

        configureDock()
    }

    private func configureDock() {
        dock.backgroundColor = Theme.paper
        dock.layer.cornerRadius = 26
        dock.layer.cornerCurve = .continuous
        dock.layer.borderWidth = 1 / UIScreen.main.scale
        dock.layer.borderColor = Theme.rule.cgColor
        dock.layer.shadowColor = UIColor.black.cgColor
        dock.layer.shadowOpacity = 0.08
        dock.layer.shadowRadius = 16
        dock.layer.shadowOffset = CGSize(width: 0, height: 5)
        view.addSubview(dock)
        dock.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            dock.centerXAnchor.constraint(equalTo: view.centerXAnchor), dock.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor, constant: -10),
            dock.heightAnchor.constraint(equalToConstant: 52), dock.widthAnchor.constraint(equalToConstant: 222),
        ])
        previous.setTitle("←", for: .normal)
        nextButton.setTitle("→", for: .normal)
        appearance.setTitle("Aa", for: .normal)
        for button in [previous, nextButton, dockReference, appearance] {
            button.setTitleColor(Theme.ink, for: .normal)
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
        self.payload = payload
        chapterIndex = min(chapterIndex, max(0, payload.readings.count - 1))
        dateButton.setTitle(payload.dateLabel.uppercased() + " ⌄", for: .normal)
        if let plan = payload.plan {
            planName.text = plan.name
            planPlace.text = plan.kind == "finite" ? "Day \(plan.day) · \(plan.totalDays ?? plan.day)" : "Day \(plan.day) · cycling"
            let fraction = plan.kind == "finite" ? CGFloat(plan.day) / CGFloat(max(1, plan.totalDays ?? plan.day)) : 0
            ledgerFillWidth.constant = max(0, view.bounds.width - 44) * min(1, fraction)
        } else {
            planName.text = "Reading plan"
            planPlace.text = nil
        }
        if payload.readings.isEmpty {
            renderEmpty(payload)
            dock.isHidden = true
            return
        }
        emptyState.isHidden = true
        readingContent.isHidden = false
        renderChapter()
        dock.isHidden = payload.readings.isEmpty
    }

    private func renderChapter() {
        guard let payload, payload.readings.indices.contains(chapterIndex) else {
            reference.text = payload?.finale == nil ? "Choose a reading plan" : "Plan complete"
            chapterMeta.text = "Open About to choose what you’ll read next."
            scripture.text = nil
            dock.isHidden = true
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
        let dockTitle = NSMutableAttributedString(string: chapter.reference, attributes: [.font: Theme.ui(14), .foregroundColor: Theme.ink])
        dockTitle.append(NSAttributedString(string: "   \(chapterIndex + 1)/\(payload.readings.count)", attributes: [.font: Theme.ui(12), .foregroundColor: Theme.faint]))
        dockReference.setAttributedTitle(dockTitle, for: .normal)
        dockReference.titleLabel?.numberOfLines = 1
        previous.isEnabled = chapterIndex > 0
        nextButton.isEnabled = chapterIndex + 1 < payload.readings.count
        listen.isHidden = chapter.audio == nil
        listen.isEnabled = chapter.audio != nil
        finishButton.isHidden = !(payload.plan?.isFinalDay == true && chapterIndex == payload.readings.count - 1)
        scroll.setContentOffset(CGPoint(x: 0, y: -scroll.adjustedContentInset.top), animated: false)
        revealChrome()
    }

    private func renderEmpty(_ payload: ReadingsPayload) {
        readingContent.isHidden = true
        audioPlayerView.isHidden = true
        emptyState.isHidden = false
        emptyState.arrangedSubviews.forEach { $0.removeFromSuperview() }
        let title: String
        let copy: String
        if let finale = payload.finale {
            let mark = UILabel.label("✓", font: Theme.reading())
            mark.textAlignment = .center
            mark.layer.borderColor = Theme.rule.cgColor
            mark.layer.borderWidth = 1 / UIScreen.main.scale
            mark.layer.cornerRadius = 42
            mark.translatesAutoresizingMaskIntoConstraints = false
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
            stats.layer.borderColor = Theme.rule.cgColor
            emptyState.addArrangedSubview(stats)
        } else if payload.plan?.status == "complete" {
            title = "You finished."
            copy = payload.plan?.name ?? "Your reading plan is complete."
        } else {
            title = "No plan"
            copy = "Nothing is scheduled. Choose a plan and today becomes day one."
        }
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

    private func attributedVerses(_ verses: [Verse]) -> NSAttributedString {
        let result = NSMutableAttributedString()
        let font = Theme.reading()
        let paragraph = NSMutableParagraphStyle()
        paragraph.lineSpacing = max(0, Theme.readingLeading - font.lineHeight)
        paragraph.paragraphSpacing = 0
        for (index, verse) in verses.enumerated() {
            if index > 0 { result.append(NSAttributedString(string: " ")) }
            result.append(NSAttributedString(string: "\(verse.verse)\u{202F}", attributes: [
                .font: Theme.ui(9), .foregroundColor: Theme.faint, .baselineOffset: 4,
            ]))
            result.append(NSAttributedString(string: verse.text, attributes: [
                .font: font, .foregroundColor: Theme.ink, .paragraphStyle: paragraph,
            ]))
        }
        return result
    }

    @objc private func previousChapter() { chapterIndex -= 1; renderChapter() }
    @objc private func nextChapter() { chapterIndex += 1; renderChapter() }

    @objc private func openChapterList() {
        guard let readings = payload?.readings else { return }
        let sheet = ChoiceSheetViewController(title: "Today’s reading", choices: readings.enumerated().map { (String($0.offset), "\($0.offset + 1).  \($0.element.reference)  ·  \($0.element.trackName ?? $0.element.listName)") }, selected: String(chapterIndex)) { [weak self] value in
            self?.chapterIndex = Int(value) ?? 0
            self?.renderChapter()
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
        guard let readings = payload?.readings, let reading = readings[safe: chapterIndex], reading.audio != nil else { return }
        readingContent.isHidden = true
        readingHeaderViews.forEach { $0.isHidden = true }
        columnTopConstraint.constant = 0
        audioPlayerView.isHidden = false
        audioPlayerView.configure(readings: readings, startingAt: chapterIndex)
        AudioPlayer.shared.play(readings, startingAt: chapterIndex)
        dock.isHidden = true
        scroll.contentInset.bottom = 0
        scroll.setContentOffset(CGPoint(x: 0, y: -scroll.adjustedContentInset.top), animated: false)
    }

    private func closeAudio() {
        AudioPlayer.shared.stop()
        audioPlayerView.isHidden = true
        readingHeaderViews.forEach { $0.isHidden = false }
        columnTopConstraint.constant = 20
        readingContent.isHidden = false
        dock.isHidden = payload?.readings.isEmpty ?? true
        scroll.contentInset.bottom = 100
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
        dock.layer.borderColor = Theme.rule.resolvedColor(with: traitCollection).cgColor
        scripture.font = Theme.reading()
        renderChapter()
    }

    func scrollViewDidScroll(_ scrollView: UIScrollView) {
        let y = max(0, scrollView.contentOffset.y + scrollView.adjustedContentInset.top)
        let maximum = max(0, scrollView.contentSize.height + scrollView.adjustedContentInset.top + scrollView.adjustedContentInset.bottom - scrollView.bounds.height)
        (parent as? AppContainerViewController)?.setReadingProgress(maximum > 0 ? y / maximum : 0)
        let remaining = maximum - y
        if y > lastScrollY + 6, y > 140 { setChrome(hidden: true) }
        else if y < lastScrollY - 6 || y < 80 { setChrome(hidden: false) }
        if remaining <= 24 { setDock(hidden: false) }
        lastScrollY = y
        (parent as? AppContainerViewController)?.setChrome(hidden: chromeHidden, scrolled: y > 2)
    }

    private func revealChrome() {
        setChrome(hidden: false)
        (parent as? AppContainerViewController)?.setChrome(hidden: false, scrolled: false)
    }

    private func setChrome(hidden: Bool) {
        chromeHidden = hidden
        setDock(hidden: hidden)
    }

    private func setDock(hidden: Bool) {
        let changes = {
            self.dock.transform = hidden ? CGAffineTransform(translationX: 0, y: 88) : .identity
            self.dock.alpha = hidden ? 0 : 1
        }
        self.dock.isUserInteractionEnabled = !hidden
        if UIAccessibility.isReduceMotionEnabled { changes() }
        else { UIView.animate(withDuration: 0.3, delay: 0, options: [.beginFromCurrentState, .curveEaseOut], animations: changes) }
    }
}

private extension Collection {
    subscript(safe index: Index) -> Element? { indices.contains(index) ? self[index] : nil }
}
