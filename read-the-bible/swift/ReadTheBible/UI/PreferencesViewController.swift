import UIKit

final class PreferencesViewController: UIViewController {
    private let scroll = UIScrollView()
    private let column = UIStackView.vertical(spacing: 0)
    private var profile: Profile?
    private var deliveryHour = 5
    private var timeZone = TimeZone.current.identifier
    private var kindleAddresses: [String] = []
    private let emailField = UITextField()
    private let emailSwitch = UISwitch()
    private let kindleSwitch = UISwitch()
    private let confirmedSwitch = UISwitch()
    private let notificationSwitch = UISwitch()
    private var emailContent = "link"
    private var emailFieldWidth: NSLayoutConstraint?
    private let settingsStack = UIStackView.vertical(spacing: 30)
    private let status = UILabel.label(font: Theme.ui(12), color: Theme.muted, lines: 0)
    private var translations: [Translation] = []
    private weak var bibleRow: RowButton?
    private weak var audioRow: DownloadRow?
    private weak var audioBlock: UIView?
    private var todayReadings: [Reading]?
    private let storageNote = UILabel.label(font: Theme.ui(12), color: Theme.faint, lines: 0)
    private var lastDownloadPaint = Date.distantPast
    private var downloadPaintPending = false
    /// One quiet line under the address, left there by an email that turned out
    /// to belong to somebody already. It lives until the reader touches the
    /// field again or leaves the screen — it is a moment, not a state.
    private var restoreNote: String?
    /// What the three sections on screen are already saying.
    private var renderedKey: String?
    /// No page title: the tab in the header already says which page this is.
    /// What is left is the one line that tells a reader with no email on file
    /// what an email would get them — and it goes when it has been answered.
    private let lede = UILabel.label("Add an email if you want the reading delivered to your inbox, and your place kept across devices.",
                                     font: Theme.ui(15), color: Theme.muted, lines: 0)
    private let ledeRow = UIStackView.vertical(spacing: 0)

    override func viewDidLoad() {
        super.viewDidLoad()
        configure()
        reload()
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        restoreNote = nil
    }

    private func configure() {
        view.backgroundColor = Theme.paper
        view.addSubview(scroll); scroll.pin(to: view)
        scroll.keyboardDismissMode = .interactive
        scroll.addSubview(column)
        column.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            column.topAnchor.constraint(equalTo: scroll.contentLayoutGuide.topAnchor, constant: 20),
            column.leadingAnchor.constraint(equalTo: scroll.frameLayoutGuide.leadingAnchor, constant: 22),
            column.trailingAnchor.constraint(equalTo: scroll.frameLayoutGuide.trailingAnchor, constant: -22),
            column.bottomAnchor.constraint(equalTo: scroll.contentLayoutGuide.bottomAnchor, constant: -56),
        ])
        ledeRow.addArrangedSubview(lede)
        ledeRow.isLayoutMarginsRelativeArrangement = true
        ledeRow.layoutMargins = UIEdgeInsets(top: 0, left: 0, bottom: 26, right: 0)
        ledeRow.isHidden = true
        column.addArrangedSubview(ledeRow)
        column.addArrangedSubview(settingsStack)
        column.setCustomSpacing(20, after: settingsStack)
        column.addArrangedSubview(status)
        emailField.keyboardType = .emailAddress; emailField.textContentType = .emailAddress; emailField.autocapitalizationType = .none; emailField.autocorrectionType = .no
        // Both colours, or the stock black label and grey placeholder stay black
        // and grey on sepia and on night.
        emailField.font = Theme.ui(13); emailField.textColor = Theme.ink; emailField.textAlignment = .right
        emailField.attributedPlaceholder = NSAttributedString(
            string: "you@example.com", attributes: [.foregroundColor: Theme.faint, .font: Theme.ui(13)]
        )
        emailField.addAction(UIAction { [weak self] _ in self?.restoreNote = nil }, for: .editingChanged)
        for toggle in [emailSwitch, kindleSwitch, confirmedSwitch, notificationSwitch] { toggle.onTintColor = Theme.ink }
        // A download outlives the sheet that started it, so every screen that
        // shows one listens rather than polls.
        NotificationCenter.default.addObserver(self, selector: #selector(downloadsChanged), name: .downloadsChanged, object: nil)
    }

    /// `keeping` is the word a save left behind. Rendering used to clear the
    /// status outright, so every "Saved." was wiped by the reload that followed
    /// it a fraction of a second later.
    func reload(keeping message: String? = nil) {
        status.setText(message ?? "Loading…", animated: false)
        Task { @MainActor in
            do {
                let profile = try await APIClient.shared.profile()
                self.profile = profile
                deliveryHour = profile.deliveryHour; timeZone = profile.timeZone; kindleAddresses = profile.kindleAddresses
                render(profile)
                status.setText(message, animated: false)
            } catch { status.setText("Delivery settings could not be loaded. Check your connection and try again.") }
        }
    }

    /// Every save reloads and every reload rebuilds all three sections, so the
    /// screen is only allowed to move when what it says has moved: a settings
    /// change dissolves, and a reload that answers with the same profile — which
    /// is most of them — does not show at all.
    private func render(_ profile: Profile) {
        let key = [
            profile.email ?? "", String(profile.emailsEnabled), profile.emailContentPreference,
            kindleAddresses.joined(separator: ","), String(profile.kindleEnabled),
            String(profile.kindleSenderConfirmed), profile.kindleSender ?? "",
            String(deliveryHour), timeZone, profile.translationPreference,
            profile.plan?.name ?? "", String(profile.lists.isEmpty), restoreNote ?? "",
            profile.translations.map(\.id).joined(separator: ","),
        ].joined(separator: "|")
        let changed = renderedKey != nil && renderedKey != key
        renderedKey = key
        let build = {
            self.settingsStack.arrangedSubviews.forEach { $0.removeFromSuperview() }
            self.translations = profile.translations
            self.ledeRow.isHidden = profile.email != nil
            self.settingsStack.addArrangedSubview(self.section("Delivery", blocks: [self.scheduleBlock(), self.emailBlock(profile), self.kindleBlock(profile), self.notificationBlock()]))
            self.settingsStack.addArrangedSubview(self.section("Downloads", blocks: [self.bibleDownloadBlock(profile), self.audioDownloadBlock(), self.storageBlock()]))
            self.settingsStack.addArrangedSubview(self.section("Reading", blocks: [self.readingBlock(profile)]))
        }
        guard changed, Theme.motion, view.window != nil else { build(); return }
        UIView.transition(with: settingsStack, duration: 0.22, options: [.transitionCrossDissolve, .allowUserInteraction]) {
            build()
            self.settingsStack.layoutIfNeeded()
        }
    }

    private func section(_ title: String, blocks: [UIView]) -> UIView {
        let stack = UIStackView.vertical(spacing: 18)
        let label = UILabel.label(title.uppercased(), font: Theme.ui(11), color: Theme.faint); label.letterSpacing(0.12)
        stack.addArrangedSubview(label)
        blocks.forEach { stack.addArrangedSubview($0) }
        return stack
    }

    private func block(title: String, group: GroupView, note: UIView? = nil, action: ActionButton? = nil) -> UIView {
        let stack = UIStackView.vertical(spacing: 10)
        stack.addArrangedSubview(UILabel.label(title, font: Theme.ui(13, weight: .semibold), color: Theme.muted))
        stack.addArrangedSubview(group)
        if let note { stack.addArrangedSubview(note) }
        if let action {
            let actions = UIStackView.horizontal([UIView(), action])
            stack.addArrangedSubview(actions)
        }
        return stack
    }

    private func scheduleBlock() -> UIView {
        let group = GroupView()
        let time = RowButton(name: "Send at", note: "Used by every enabled delivery method", value: hourLabel(deliveryHour))
        time.setAccessory("chevron.down", tint: Theme.faint)
        time.addAction(UIAction { [weak self, weak time] _ in
            guard let self else { return }
            present(ChoiceSheetViewController(title: "Send at", choices: (0..<24).map { (String($0), self.hourLabel($0)) }, selected: String(deliveryHour)) { value in
                self.deliveryHour = Int(value) ?? 5; time?.valueLabel.setText(self.hourLabel(self.deliveryHour)); time?.accessibilityValue = self.hourLabel(self.deliveryHour)
            }, animated: false)
        }, for: .touchUpInside)
        let zone = RowButton(name: "Time zone", value: shortZone(timeZone))
        zone.setAccessory("chevron.down", tint: Theme.faint)
        zone.addAction(UIAction { [weak self, weak zone] _ in self?.pickTimeZone(zone) }, for: .touchUpInside)
        group.addRow(time); group.addRow(zone)
        let save = ActionButton("Save schedule")
        save.addAction(UIAction { [weak self, weak save] _ in self?.save(save, working: "Saving…") {
            let hour = self?.deliveryHour ?? 5
            let zone = self?.timeZone ?? TimeZone.current.identifier
            try await APIClient.shared.saveSchedule(hour: hour, timeZone: zone)
            try await NotificationManager.shared.rescheduleIfEnabled(hour: hour, timeZone: zone)
            return "Schedule saved."
        } }, for: .touchUpInside)
        return block(title: "Daily schedule", group: group, action: save)
    }

    /// Six hundred identifiers is a list nobody reads. Ask for the part of the
    /// world first, then the city in it; the saved value stays a full identifier.
    private func pickTimeZone(_ row: RowButton?) {
        let zonesByRegion = Dictionary(grouping: TimeZone.knownTimeZoneIdentifiers, by: zoneRegion)
        let regions = zonesByRegion.keys.sorted().map { ($0, $0) }
        present(ChoiceSheetViewController(title: "Time zone", choices: regions, selected: zoneRegion(timeZone)) { [weak self] region in
            guard let self else { return }
            let zones = (zonesByRegion[region] ?? []).map { ($0, self.zoneCity($0)) }.sorted { $0.1.localizedStandardCompare($1.1) == .orderedAscending }
            guard zones.count > 1 else { zones.first.map { self.applyTimeZone($0.0, to: row) }; return }
            self.presentAfterCurrent(ChoiceSheetViewController(title: region, choices: zones, selected: self.timeZone) { identifier in
                self.applyTimeZone(identifier, to: row)
            })
        }, animated: false)
    }

    private func applyTimeZone(_ identifier: String, to row: RowButton?) {
        timeZone = identifier
        row?.valueLabel.setText(shortZone(identifier))
        row?.accessibilityValue = shortZone(identifier)
    }

    /// A choice sheet runs its action and then closes itself, so a second sheet
    /// has to wait for the first one to finish leaving before it can rise. The
    /// first sheet says when that is; nothing has to sit and watch for it.
    private func presentAfterCurrent(_ controller: UIViewController) {
        guard let current = presentedViewController as? SheetViewController else {
            present(controller, animated: false)
            return
        }
        current.afterClose = { [weak self] in self?.present(controller, animated: false) }
    }

    private func emailBlock(_ profile: Profile) -> UIView {
        emailField.text = profile.email
        emailSwitch.isOn = profile.emailsEnabled
        emailContent = profile.emailContentPreference
        let group = GroupView()
        group.addRow(emailAddressRow())
        let emailToggle = SwitchRow(name: "Daily email", note: profile.emailsEnabled ? "Scheduled" : "Nothing scheduled"); emailToggle.toggle.isOn = profile.emailsEnabled; emailToggle.toggle.addAction(UIAction { [weak self] action in self?.emailSwitch.isOn = (action.sender as! UISwitch).isOn }, for: .valueChanged); group.addRow(emailToggle)
        let contents = RowButton(name: "Contents", value: emailContentLabel(emailContent))
        contents.setAccessory("chevron.down", tint: Theme.faint)
        contents.addAction(UIAction { [weak self, weak contents] _ in
            guard let self else { return }
            self.present(ChoiceSheetViewController(title: "Email contents", choices: [("link", "List and link"), ("full", "Full text")], selected: self.emailContent) { choice in
                self.emailContent = choice
                contents?.valueLabel.setText(self.emailContentLabel(choice))
                contents?.accessibilityValue = self.emailContentLabel(choice)
            }, animated: false)
        }, for: .touchUpInside)
        group.addRow(contents)
        let save = ActionButton("Save email")
        save.addAction(UIAction { [weak self, weak save, weak emailToggle] _ in
            self?.saveEmailSettings(save, enabled: emailToggle?.toggle.isOn ?? false)
        }, for: .touchUpInside)
        return block(title: "Email", group: group, note: restoreNote.map(noteLabel), action: save)
    }

    /// The address is saved first, because it decides who the rest of the form
    /// is being saved for. An address that already belongs to a reader is not a
    /// change to this profile — it is a different profile, restored onto this
    /// device — so the toggles on screen are not written over it. They are
    /// thrown away and the screen is rebuilt from the account that answered.
    private func saveEmailSettings(_ button: ActionButton?, enabled: Bool) {
        let address = emailField.text?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let content = emailContent
        let known = profile?.email
        button?.isEnabled = false
        button?.setConfiguredTitle("Saving…")
        status.setText(nil, animated: false)
        Task { @MainActor in
            do {
                if !address.isEmpty, address.caseInsensitiveCompare(known ?? "") != .orderedSame {
                    let identity = try await APIClient.shared.adoptIdentity(email: address, timeZone: timeZone)
                    if identity.existing {
                        button?.setConfiguredTitle("Welcome back")
                        button?.isEnabled = true
                        adopt(identity.account)
                        return
                    }
                }
                try await APIClient.shared.saveEmail(enabled: enabled, content: content)
                button?.setConfiguredTitle("Saved")
                reload(keeping: enabled ? "Daily email saved." : "Daily email is off.")
            } catch {
                showError(error)
                button?.setConfiguredTitle("Try again")
                button?.isEnabled = true
            }
        }
    }

    /// A whole reader arrived. Everything held on this screen — the toggles,
    /// the Kindle list, today's chapters behind the audio row — was another
    /// account's, so none of it is kept, and the reload that repaints this
    /// screen repaints Today and About with it.
    private func adopt(_ account: Bootstrap?) {
        restoreNote = restoreLine(account)
        todayReadings = nil
        UINotificationFeedbackGenerator().notificationOccurred(.success)
        NotificationCenter.default.post(name: .profileChanged, object: nil, userInfo: ["reset": true])
    }

    private func restoreLine(_ account: Bootstrap?) -> String {
        guard let plan = account?.plan else { return "Welcome back — your place and preferences are loaded." }
        return "Welcome back — \(plan.name), day \(plan.day), and your preferences are loaded."
    }

    /// The confirmation belongs beside the field that earned it, not at the
    /// foot of a screen the reader would have to scroll to. It rises rather
    /// than appears.
    private func noteLabel(_ text: String) -> UIView {
        let label = UILabel.label(text, font: Theme.ui(12), color: Theme.muted, lines: 0)
        guard Theme.motion else { return label }
        label.alpha = 0
        label.transform = CGAffineTransform(translationX: 0, y: 4)
        DispatchQueue.main.async { [weak label] in
            guard let label, label.window != nil else { label?.alpha = 1; label?.transform = .identity; return }
            UIView.animate(withDuration: 0.28, delay: 0, options: [.curveEaseOut]) {
                label.alpha = 1
                label.transform = .identity
            }
        }
        return label
    }

    /// A tap anywhere on the row puts the caret in the field, and the field keeps
    /// at least two fifths of the width so a real address has room to show.
    private func emailAddressRow() -> UIView {
        let row = UIControl()
        let labels = UIStackView.vertical([
            UILabel.label("Your email", font: Theme.ui()),
            UILabel.label("Saves your place and delivery settings", font: Theme.ui(11), color: Theme.faint, lines: 0),
        ], spacing: 1)
        let content = UIStackView.horizontal([labels, emailField], spacing: 12)
        content.alignment = .center
        row.addSubview(content)
        content.pin(to: row, insets: UIEdgeInsets(top: 4, left: 16, bottom: 4, right: 16))
        emailFieldWidth?.isActive = false
        let width = emailField.widthAnchor.constraint(greaterThanOrEqualTo: row.widthAnchor, multiplier: 0.4)
        width.isActive = true
        emailFieldWidth = width
        row.heightAnchor.constraint(greaterThanOrEqualToConstant: 64).isActive = true
        row.addAction(UIAction { [weak self] _ in self?.emailField.becomeFirstResponder() }, for: .touchUpInside)
        return row
    }

    private func emailContentLabel(_ value: String) -> String { value == "full" ? "Full text" : "List and link" }

    private func kindleBlock(_ profile: Profile) -> UIView {
        kindleSwitch.isOn = profile.kindleEnabled; confirmedSwitch.isOn = profile.kindleSenderConfirmed
        let group = GroupView()
        for address in kindleAddresses {
            let row = RowButton(name: address)
            row.setAccessory("minus.circle", tint: Theme.muted)
            row.accessibilityHint = "Removes this Kindle address"
            row.addAction(UIAction { [weak self] _ in self?.confirmRemoveKindle(address) }, for: .touchUpInside)
            group.addRow(row)
        }
        let add = RowButton(name: "Add a Kindle", note: "name_123@kindle.com")
        add.setAccessory("plus", tint: Theme.muted)
        add.addAction(UIAction { [weak self] _ in self?.promptKindle() }, for: .touchUpInside); group.addRow(add)
        let enabled = SwitchRow(name: "Daily Kindle delivery", note: profile.kindleEnabled ? "Scheduled" : "Nothing scheduled"); enabled.toggle.isOn = kindleSwitch.isOn; enabled.toggle.addAction(UIAction { [weak self] action in self?.kindleSwitch.isOn = (action.sender as! UISwitch).isOn }, for: .valueChanged); group.addRow(enabled)
        let confirmed = SwitchRow(name: profile.kindleSender.map { "\($0) is approved" } ?? "Sending address approved"); confirmed.toggle.isOn = confirmedSwitch.isOn; confirmed.toggle.addAction(UIAction { [weak self] action in self?.confirmedSwitch.isOn = (action.sender as! UISwitch).isOn }, for: .valueChanged); group.addRow(confirmed)
        let test = RowButton(name: "Send today’s reading to all")
        test.setAccessory("arrow.right", tint: Theme.muted)
        test.addAction(UIAction { [weak self, weak test] _ in
            Task { @MainActor in
                guard let self else { return }
                do {
                    try await APIClient.shared.saveKindle(addresses: self.kindleAddresses, enabled: self.kindleSwitch.isOn, confirmed: self.confirmedSwitch.isOn)
                    let result = try await APIClient.shared.sendKindleTest()
                    self.setNote(test, "Sent to \(result.sent ?? self.kindleAddresses.count) Kindle devices.")
                } catch { self.showError(error) }
            }
        }, for: .touchUpInside)
        group.addRow(test)
        let save = ActionButton("Save Kindle")
        save.addAction(UIAction { [weak self, weak save] _ in self?.save(save, working: "Saving…") { guard let self else { return "" }; try await APIClient.shared.saveKindle(addresses: self.kindleAddresses, enabled: self.kindleSwitch.isOn, confirmed: self.confirmedSwitch.isOn); return "Kindle destinations saved." } }, for: .touchUpInside)
        return block(title: "Kindle", group: group, action: save)
    }

    private func notificationBlock() -> UIView {
        let group = GroupView()
        let row = SwitchRow(name: "Daily notification", note: "Every device is set separately.")
        Task { row.toggle.isOn = await NotificationManager.shared.isEnabled(); self.notificationSwitch.isOn = row.toggle.isOn }
        row.toggle.addAction(UIAction { [weak self, weak row] action in
            let toggle = action.sender as! UISwitch
            let wanted = toggle.isOn
            Task { @MainActor in
                do {
                    let on = try await NotificationManager.shared.setEnabled(wanted, hour: self?.deliveryHour ?? 5, timeZone: self?.timeZone ?? TimeZone.current.identifier)
                    toggle.isOn = on
                    self?.notificationSwitch.isOn = on
                    // The system prompt is offered once. A reader who declines
                    // it gets `false` back and no error, and a switch sliding
                    // itself off with nothing said reads as a bug rather than
                    // as an answer — so say where the answer now lives.
                    self?.setNote(row, wanted && !on
                        ? "Notifications were declined for Read the Bible. Turn them on in iOS Settings › Notifications."
                        : on ? "On. Your reading will find you each morning." : "Off. This device will not be notified.")
                } catch {
                    toggle.isOn = false
                    self?.notificationSwitch.isOn = false
                    self?.setNote(row, error.localizedDescription)
                }
            }
        }, for: .valueChanged)
        group.addRow(row)
        let test = RowButton(name: "Send a test notification", note: "Arrives a moment after you tap")
        test.setAccessory("arrow.right", tint: Theme.muted)
        test.addAction(UIAction { [weak self, weak test] _ in
            Task { @MainActor in
                do {
                    try await NotificationManager.shared.sendTest()
                    UINotificationFeedbackGenerator().notificationOccurred(.success)
                    // The banner is two seconds behind the tap. The row says so
                    // itself rather than leaving the answer at the foot of the
                    // screen, where a reader up here would never see it.
                    self?.setNote(test, "Sent — it will arrive in a moment.")
                }
                catch { self?.setNote(test, error.localizedDescription) }
            }
        }, for: .touchUpInside)
        group.addRow(test)
        return block(title: "Notifications", group: group)
    }

    private func setNote(_ row: RowButton?, _ text: String) {
        reveal(note: row?.noteLabel, text)
        row?.accessibilityValue = text
    }

    private func setNote(_ row: SwitchRow?, _ text: String) {
        reveal(note: row?.noteLabel, text)
        row?.accessibilityHint = text
    }

    /// A row answering for itself, in the place the reader is already looking.
    /// The line may not have been there at all, so the row grows into it.
    private func reveal(note label: UILabel?, _ text: String) {
        guard let label else { return }
        label.numberOfLines = 0
        UIAccessibility.post(notification: .announcement, argument: text)
        guard label.isHidden || label.text == nil else { label.setText(text); return }
        label.text = text
        guard Theme.motion, label.window != nil else { label.isHidden = false; return }
        UIView.animate(withDuration: 0.22, delay: 0, options: [.curveEaseOut]) {
            label.isHidden = false
            self.view.layoutIfNeeded()
        }
    }

    private func bibleDownloadBlock(_ profile: Profile) -> UIView {
        let group = GroupView()
        let row = RowButton(name: "Bible text", note: bibleSummary())
        row.setAccessory("chevron.right", tint: Theme.faint)
        row.accessibilityHint = "Opens the list of editions you can keep on this device"
        row.addAction(UIAction { [weak self] _ in
            self?.present(BibleDownloadsSheet(translations: profile.translations, current: profile.translationPreference), animated: false)
        }, for: .touchUpInside)
        bibleRow = row
        group.addRow(row)
        return block(title: "Read without a connection", group: group)
    }

    /// What the closed row has to say for itself: what is on the device, or what
    /// is arriving right now.
    private func bibleSummary() -> String {
        if let stage = DownloadManager.shared.running.first(where: { $0.key.hasPrefix("bible:") })?.value { return stage.note }
        let installed = DownloadManager.shared.installedEditions()
        guard !installed.isEmpty else { return "Nothing downloaded yet" }
        let bytes = installed.reduce(0) { $0 + $1.compressedBytes }
        let names = installed.count > 3
            ? "\(installed.count) versions"
            : installed.map { shortName($0.id) }.sorted().joined(separator: ", ")
        return "\(names) · \(DownloadManager.megabytes(bytes))"
    }

    private func shortName(_ id: String) -> String {
        translations.first { $0.id == id }?.shortName ?? id.uppercased()
    }

    /// Today's audio is one row with five states of its own. It stays out of
    /// sight until we know today has audio at all — a version without it says
    /// nothing rather than apologising.
    private func audioDownloadBlock() -> UIView {
        let group = GroupView()
        let row = DownloadRow(name: "Today’s chapters")
        row.addAction(UIAction { [weak self] _ in self?.tapAudio() }, for: .touchUpInside)
        audioRow = row
        group.addRow(row)
        let wrapper = block(title: "Today’s audio", group: group)
        wrapper.isHidden = true
        wrapper.alpha = 0
        audioBlock = wrapper
        loadAudio()
        return wrapper
    }

    private func loadAudio() {
        if todayReadings != nil { refreshAudio(animated: false); return }
        Task { @MainActor in
            guard let payload = try? await APIClient.shared.readings() else { return }
            todayReadings = payload.readings
            refreshAudio(animated: true)
        }
    }

    private func refreshAudio(animated: Bool) {
        guard let row = audioRow, let readings = todayReadings else { return }
        let status = DownloadManager.shared.audioStatus(readings)
        guard status.total > 0 else { return }
        reveal(audioBlock, animated: animated)
        let key = DownloadManager.audioKey
        if let stage = DownloadManager.shared.stage(for: key) {
            row.set(.working(stage.note, stage.fraction), animated: animated)
        } else if let failure = DownloadManager.shared.failure(for: key) {
            row.set(.failed(failure), animated: animated)
        } else if status.held == status.total {
            row.set(.installed("On this device · \(DownloadManager.megabytes(status.bytes))"), animated: animated)
        } else if status.held > 0 {
            row.set(.available("\(status.held) of \(status.total) chapters are here"), animated: animated)
        } else {
            row.set(.available("\(status.total) chapters, ready to listen offline"), animated: animated)
        }
    }

    private func reveal(_ view: UIView?, animated: Bool) {
        guard let view, view.isHidden else { return }
        guard animated, Theme.motion, view.window != nil else { view.isHidden = false; view.alpha = 1; return }
        UIView.animate(withDuration: 0.28, delay: 0, options: [.curveEaseInOut]) {
            view.isHidden = false
            view.alpha = 1
            view.superview?.layoutIfNeeded()
        }
    }

    private func tapAudio() {
        guard let readings = todayReadings, let row = audioRow else { return }
        switch row.phase {
        case .waiting: break
        case .working: DownloadManager.shared.cancel(DownloadManager.audioKey)
        case .installed: confirmRemoveAudio(readings)
        case .available, .update, .failed:
            DownloadManager.shared.clearFailure(DownloadManager.audioKey)
            UIImpactFeedbackGenerator(style: .light).impactOccurred()
            DownloadManager.shared.startAudio(readings)
        }
    }

    /// Taking a day of audio off the device is a decision, not the same tap that
    /// put it there.
    private func confirmRemoveAudio(_ readings: [Reading]) {
        let bytes = DownloadManager.shared.audioStatus(readings).bytes
        let alert = UIAlertController(
            title: "Remove today’s audio?",
            message: "\(DownloadManager.megabytes(bytes)) leaves this device. You can download it again while you have a connection.",
            preferredStyle: .alert
        )
        alert.addAction(UIAlertAction(title: "Keep", style: .cancel))
        alert.addAction(UIAlertAction(title: "Remove", style: .destructive) { [weak self] _ in
            do { try DownloadManager.shared.removeAudio(readings); UINotificationFeedbackGenerator().notificationOccurred(.success) }
            catch { self?.showError(error) }
            NotificationCenter.default.post(name: .downloadsChanged, object: nil)
        })
        present(alert, animated: true)
    }

    private func storageBlock() -> UIView {
        storageNote.setText(storageLine(), animated: false)
        return storageNote
    }

    private func storageLine() -> String {
        let bytes = DownloadManager.shared.storageUsed()
        return bytes == 0
            ? "Nothing is stored on this device yet."
            : "Downloads use \(DownloadManager.megabytes(bytes)) on this device."
    }

    /// Progress arrives many times a second and both summaries here are read off
    /// the file system, so the screen is repainted four times a second at most.
    /// The bar in the row eases between those, and looks continuous anyway.
    @objc private func downloadsChanged() {
        let since = Date().timeIntervalSince(lastDownloadPaint)
        guard since < 0.25 else { paintDownloadState(); return }
        guard !downloadPaintPending else { return }
        downloadPaintPending = true
        DispatchQueue.main.asyncAfter(deadline: .now() + (0.25 - since)) { [weak self] in
            self?.downloadPaintPending = false
            self?.paintDownloadState()
        }
    }

    private func paintDownloadState() {
        lastDownloadPaint = Date()
        bibleRow?.noteLabel.setText(bibleSummary())
        storageNote.setText(storageLine())
        refreshAudio(animated: true)
    }

    private func readingBlock(_ profile: Profile) -> UIView {
        let group = GroupView()
        let version = RowButton(name: "Bible version", value: profile.translations.first { $0.id == profile.translationPreference }?.shortName ?? profile.translationPreference.uppercased())
        version.setAccessory("chevron.down", tint: Theme.faint)
        version.addAction(UIAction { [weak self, weak version] _ in
            guard let self else { return }
            present(ChoiceSheetViewController(title: "Bible version", choices: profile.translations.map { ($0.id, "\($0.shortName) — \($0.name)") }, selected: profile.translationPreference) { choice in
                version?.valueLabel.setText(choice.uppercased()); Task { try? await APIClient.shared.savePreference(translation: choice); NotificationCenter.default.post(name: .profileChanged, object: nil) }
            }, animated: false)
        }, for: .touchUpInside); group.addRow(version)
        // The row above it opens a sheet and says so with a chevron; this one
        // opened the same kind of sheet while looking like a line of type. It
        // now wears the app's own way on: an action in ink, and the chevron.
        let adjustable = !profile.lists.isEmpty
        let place = RowButton(name: "Starting chapters", note: profile.plan?.name, value: adjustable ? "Adjust" : "Unavailable")
        place.isEnabled = adjustable
        if adjustable {
            place.valueLabel.font = Theme.ui(14, weight: .semibold)
            place.valueLabel.textColor = Theme.ink
            place.setAccessory("chevron.right", tint: Theme.faint)
            place.accessibilityHint = "Opens today’s chapter for each list"
        }
        place.addAction(UIAction { [weak self] _ in self?.present(PositionsViewController(profile: profile), animated: false) }, for: .touchUpInside); group.addRow(place)
        return block(title: "What you read", group: group)
    }

    /// Removing a destination is a real decision, so the row asks first.
    private func confirmRemoveKindle(_ address: String) {
        let alert = UIAlertController(title: "Remove \(address)?", message: "It stops receiving the daily reading once you save.", preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel))
        alert.addAction(UIAlertAction(title: "Remove", style: .destructive) { [weak self] _ in
            guard let self else { return }
            kindleAddresses.removeAll { $0 == address }
            if let profile { render(profile) }
        })
        present(alert, animated: true)
    }

    private func promptKindle() {
        let alert = UIAlertController(title: "Add a Kindle", message: nil, preferredStyle: .alert)
        alert.addTextField { $0.placeholder = "name_123@kindle.com"; $0.keyboardType = .emailAddress; $0.autocapitalizationType = .none }
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel))
        alert.addAction(UIAlertAction(title: "Add", style: .default) { [weak self, weak alert] _ in
            guard let value = alert?.textFields?.first?.text?.lowercased(), value.hasSuffix("@kindle.com"), self?.kindleAddresses.count ?? 3 < 3 else { return }
            self?.kindleAddresses.append(value); if let profile = self?.profile { self?.render(profile) }
        })
        present(alert, animated: true)
    }

    private func save(_ button: UIButton?, working: String, operation: @escaping () async throws -> String) {
        button?.isEnabled = false; button?.setConfiguredTitle(working); status.setText(nil, animated: false)
        Task { @MainActor in
            do { let message = try await operation(); button?.setConfiguredTitle("Saved"); reload(keeping: message) }
            catch { showError(error); button?.setConfiguredTitle("Try again"); button?.isEnabled = true }
        }
    }

    private func hourLabel(_ hour: Int) -> String { "\((hour + 11) % 12 + 1):00 \(hour < 12 ? "AM" : "PM")" }
    private func shortZone(_ zone: String) -> String { zone.split(separator: "/").dropFirst().joined(separator: " — ").replacingOccurrences(of: "_", with: " ") }
    private func zoneRegion(_ zone: String) -> String { zone.split(separator: "/").first.map(String.init) ?? zone }
    private func zoneCity(_ zone: String) -> String {
        let city = shortZone(zone)
        return city.isEmpty ? zone.replacingOccurrences(of: "_", with: " ") : city
    }
}

/// The shelf: every edition on offer, what each costs, and which of them are
/// already here. A download started from this sheet belongs to DownloadManager,
/// so the reader can close it and let thirty megabytes finish on their own.
final class BibleDownloadsSheet: SheetViewController {
    /// The shelf is the same nine editions every time it is opened. Keeping the
    /// last manifest means the second open has its rows before the sheet rises,
    /// rather than filling in under the reader a moment later.
    private static var lastEditions: [OfflineEdition] = []

    private let translations: [Translation]
    private let current: String
    private let list = UIStackView.vertical()
    private let summary = UILabel.label(font: Theme.ui(12), color: Theme.faint, lines: 0)
    private let message = UILabel.label(font: Theme.ui(), color: Theme.muted, lines: 0)
    private let retry = ActionButton("Try again", hollow: true)
    private var rows: [String: DownloadRow] = [:]
    private var editions: [OfflineEdition] = []
    /// What is on the shelf, read from disk. Progress ticks arrive many times a
    /// second and none of them can change this, so it is re-read only when the
    /// set of running downloads moves or something is removed.
    private var shelf: [String: OfflineEdition] = [:]
    private var shelfIsCurrent = false
    private var lastRunning: Set<String> = []

    init(translations: [Translation], current: String) {
        self.translations = translations
        self.current = current
        super.init(title: "Bible text")
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        // Nine editions always fill the sheet, so it is given that height from
        // the start and keeps it. The sheet rises once; nothing about it grows
        // or fades while the reader is watching it arrive.
        fixedHeightRatio = maxHeightRatio
        contentStack.addArrangedSubview(UILabel.label(
            "Complete editions stay on this device and keep the reading available without a connection.",
            font: Theme.ui(), color: Theme.muted, lines: 0
        ))
        message.text = "Checking this device…"
        contentStack.addArrangedSubview(message)
        // Nine editions are taller than any sheet, so what is already here is
        // said at the top rather than at the foot of a list nobody scrolls to.
        contentStack.addArrangedSubview(summary)
        contentStack.setCustomSpacing(8, after: summary)
        contentStack.addArrangedSubview(list)
        retry.isHidden = true
        retry.addAction(UIAction { [weak self] _ in self?.load() }, for: .touchUpInside)
        contentStack.addArrangedSubview(UIStackView.horizontal([retry, UIView()]))
        summary.isHidden = true
        let done = ActionButton("Done")
        done.addTarget(self, action: #selector(close), for: .touchUpInside)
        footer.addArrangedSubview(done)
        NotificationCenter.default.addObserver(self, selector: #selector(downloadsChanged), name: .downloadsChanged, object: nil)
        // Built before the sheet is on screen. The shelf is the same nine names
        // every time, and this device already knows which of them are here, so
        // the sheet has its list from the first frame; only what each one costs
        // has to come off the network.
        editions = Self.lastEditions
        build()
        load()
    }

    private func load() {
        retry.isHidden = true
        Task { @MainActor in
            do {
                editions = try await DownloadManager.shared.manifest().editions
                Self.lastEditions = editions
                build()
            } catch {
                // A shelf nobody can price is not a shelf. It is cleared and
                // the sheet says why.
                guard editions.isEmpty else { return }
                list.arrangedSubviews.forEach { $0.removeFromSuperview() }
                rows = [:]
                summary.isHidden = true
                message.setText("The editions could not be listed. \(error.localizedDescription)", animated: false)
                message.isHidden = false
                retry.isHidden = false
            }
        }
    }

    private func build() {
        list.arrangedSubviews.forEach { $0.removeFromSuperview() }
        rows = [:]
        // Before the manifest lands the names come from the reader's own
        // catalog, in the order the manifest uses, so the rows the sheet opened
        // with are the rows it keeps once the sizes arrive.
        let identifiers = editions.isEmpty ? translations.map(\.id).sorted() : editions.map(\.id)
        for (index, identifier) in identifiers.enumerated() {
            if index > 0 { list.addArrangedSubview(HairlineView()) }
            let row = DownloadRow(name: name(identifier))
            // The manifest prices a download; the receipt on disk is enough to
            // take one off again.
            if let edition = editions.first(where: { $0.id == identifier })
                ?? DownloadManager.shared.installedEdition(identifier) {
                row.addAction(UIAction { [weak self] _ in self?.tapped(edition) }, for: .touchUpInside)
            }
            rows[identifier] = row
            list.addArrangedSubview(row)
        }
        message.isHidden = true
        summary.isHidden = false
        // The shelf is simply there: no fade, no stagger, and no row dissolving
        // from "checking" into its real state while the sheet is still rising.
        refresh(animated: false)
        // Laid out straight away, so the height update the stack schedules for
        // itself has nothing left to animate.
        updateSheetHeight(animated: false)
    }

    @objc private func downloadsChanged() { refresh(animated: true) }

    private func refresh(animated: Bool) {
        let running = Set(DownloadManager.shared.running.keys).union(DownloadManager.shared.failures.keys)
        if running != lastRunning || !shelfIsCurrent {
            lastRunning = running
            shelfIsCurrent = true
            shelf = Dictionary(DownloadManager.shared.installedEditions().map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        }
        for (identifier, row) in rows { row.set(state(of: identifier), animated: animated) }
        summary.setText(summaryLine(shelf.values.sorted { $0.id < $1.id }), animated: animated)
    }

    private func state(of identifier: String) -> DownloadRow.Phase {
        let key = DownloadManager.bibleKey(identifier)
        if let stage = DownloadManager.shared.stage(for: key) { return .working(stage.note, stage.fraction) }
        if let failure = DownloadManager.shared.failure(for: key) { return .failed(failure) }
        let mine = identifier == current ? " · Your reading version" : ""
        let installed = shelf[identifier]
        guard let edition = editions.first(where: { $0.id == identifier }) else {
            // Before the manifest lands, what is already here is known; what a
            // download would cost is not.
            guard let installed else { return .waiting("Checking this device…") }
            return .installed("On this device · \(DownloadManager.megabytes(installed.compressedBytes))\(mine)")
        }
        guard let installed else {
            return .available("\(DownloadManager.megabytes(edition.compressedBytes)) download\(mine)")
        }
        guard installed.hash == edition.hash else {
            return .update("A newer text is available · \(DownloadManager.megabytes(edition.compressedBytes))")
        }
        return .installed("On this device · \(DownloadManager.megabytes(installed.compressedBytes))\(mine)")
    }

    private func tapped(_ edition: OfflineEdition) {
        guard let row = rows[edition.id] else { return }
        let key = DownloadManager.bibleKey(edition.id)
        switch row.phase {
        case .waiting: break
        case .working: DownloadManager.shared.cancel(key)
        case .installed: confirmRemove(edition)
        case .available, .update, .failed:
            DownloadManager.shared.clearFailure(key)
            UIImpactFeedbackGenerator(style: .light).impactOccurred()
            DownloadManager.shared.startBible(edition)
        }
    }

    /// Removing an edition is a decision, so it is never the tap that downloads
    /// one: the row that is already here asks first.
    private func confirmRemove(_ edition: OfflineEdition) {
        let bytes = DownloadManager.shared.installedEdition(edition.id)?.compressedBytes ?? edition.compressedBytes
        let alert = UIAlertController(
            title: "Remove \(name(edition.id))?",
            message: "\(DownloadManager.megabytes(bytes)) leaves this device. You can download it again whenever you have a connection.",
            preferredStyle: .alert
        )
        alert.addAction(UIAlertAction(title: "Keep", style: .cancel))
        alert.addAction(UIAlertAction(title: "Remove", style: .destructive) { [weak self] _ in
            do { try DownloadManager.shared.remove(edition.id); UINotificationFeedbackGenerator().notificationOccurred(.success) }
            catch { self?.showError(error) }
            self?.shelfIsCurrent = false
            NotificationCenter.default.post(name: .downloadsChanged, object: nil)
        })
        present(alert, animated: true)
    }

    private func summaryLine(_ installed: [OfflineEdition]) -> String {
        guard !installed.isEmpty else { return "Nothing is downloaded yet." }
        let bytes = installed.reduce(0) { $0 + $1.compressedBytes }
        let names = installed.map { shortName($0.id) }.sorted().joined(separator: ", ")
        return "\(names) on this device · \(DownloadManager.megabytes(bytes)). Tap one to remove it."
    }

    private func name(_ id: String) -> String { translations.first { $0.id == id }?.name ?? id.uppercased() }
    private func shortName(_ id: String) -> String { translations.first { $0.id == id }?.shortName ?? id.uppercased() }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }
}

final class PositionsViewController: SheetViewController {
    private let profile: Profile
    private var positions: [String: Int] = [:]

    init(profile: Profile) { self.profile = profile; super.init(title: "Starting chapters") }

    override func viewDidLoad() {
        super.viewDidLoad()
        contentStack.addArrangedSubview(UILabel.label("Choose today’s chapter for each list. Tomorrow continues from the place you save.", font: Theme.ui(), color: Theme.muted, lines: 0))
        for (index, list) in profile.lists.enumerated() {
            positions[list.trackId] = list.position
            let row = RowButton(name: list.name, value: list.options.first { $0.position == list.position }?.reference)
            row.setAccessory("chevron.down", tint: Theme.faint)
            row.addAction(UIAction { [weak self, weak row] _ in
                guard let self else { return }
                self.present(ChoiceSheetViewController(title: list.name, choices: list.options.map { (String($0.position), $0.reference) }, selected: String(self.positions[list.trackId] ?? list.position)) { choice in
                    self.positions[list.trackId] = Int(choice) ?? list.position
                    let reference = list.options.first { $0.position == Int(choice) }?.reference
                    row?.valueLabel.setText(reference); row?.accessibilityValue = reference
                }, animated: false)
            }, for: .touchUpInside)
            if index > 0 { contentStack.addArrangedSubview(HairlineView()) }
            contentStack.addArrangedSubview(row)
        }
        let save = ActionButton("Save starting chapters")
        save.addAction(UIAction { [weak self, weak save] _ in
            guard let self, let plan = profile.plan else { return }
            save?.isEnabled = false
            Task { @MainActor in
                do { try await APIClient.shared.savePositions(self.positions, planID: plan.id, revision: self.profile.planRevision); NotificationCenter.default.post(name: .profileChanged, object: nil); self.close() }
                catch {
                    self.showError(error)
                    save?.isEnabled = true
                    if case APIError.conflict = error {
                        NotificationCenter.default.post(name: .profileChanged, object: nil)
                        self.close()
                    }
                }
            }
        }, for: .touchUpInside)
        footer.addArrangedSubview(save)
    }
    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }
}
