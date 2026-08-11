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
    private let pageHeader = PageHeaderView(caption: "Preferences", title: "Preferences", lede: "How the reading reaches you, and what stays on this device.")

    override func viewDidLoad() {
        super.viewDidLoad()
        configure()
        reload()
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
        column.addArrangedSubview(pageHeader)
        column.setCustomSpacing(30, after: column.arrangedSubviews.last!)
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
        for toggle in [emailSwitch, kindleSwitch, confirmedSwitch, notificationSwitch] { toggle.onTintColor = Theme.ink }
    }

    func reload() {
        status.text = "Loading…"
        Task { @MainActor in
            do {
                let profile = try await APIClient.shared.profile()
                self.profile = profile
                deliveryHour = profile.deliveryHour; timeZone = profile.timeZone; kindleAddresses = profile.kindleAddresses
                render(profile)
            } catch { status.text = "Delivery settings could not be loaded. Check your connection and try again." }
        }
    }

    private func render(_ profile: Profile) {
        settingsStack.arrangedSubviews.forEach { $0.removeFromSuperview() }
        status.text = nil
        pageHeader.ledeLabel?.text = profile.email == nil
            ? "Add an email if you want the reading delivered to your inbox."
            : "How the reading reaches you, and what stays on this device."
        settingsStack.addArrangedSubview(section("Delivery", blocks: [scheduleBlock(), emailBlock(profile), kindleBlock(profile), notificationBlock()]))
        settingsStack.addArrangedSubview(section("Downloads", blocks: [bibleDownloadBlock(profile), audioDownloadBlock()]))
        settingsStack.addArrangedSubview(section("Reading", blocks: [readingBlock(profile)]))
    }

    private func section(_ title: String, blocks: [UIView]) -> UIView {
        let stack = UIStackView.vertical(spacing: 18)
        let label = UILabel.label(title.uppercased(), font: Theme.ui(11), color: Theme.faint); label.letterSpacing(0.12)
        stack.addArrangedSubview(label)
        blocks.forEach { stack.addArrangedSubview($0) }
        return stack
    }

    private func block(title: String, group: GroupView, action: ActionButton? = nil) -> UIView {
        let stack = UIStackView.vertical(spacing: 10)
        stack.addArrangedSubview(UILabel.label(title, font: Theme.ui(13, weight: .semibold), color: Theme.muted))
        stack.addArrangedSubview(group)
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
                self.deliveryHour = Int(value) ?? 5; time?.valueLabel.text = self.hourLabel(self.deliveryHour); time?.accessibilityValue = self.hourLabel(self.deliveryHour)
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
        row?.valueLabel.text = shortZone(identifier)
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
                contents?.valueLabel.text = self.emailContentLabel(choice)
                contents?.accessibilityValue = self.emailContentLabel(choice)
            }, animated: false)
        }, for: .touchUpInside)
        group.addRow(contents)
        let save = ActionButton("Save email")
        save.addAction(UIAction { [weak self, weak save] _ in
            self?.save(save, working: "Saving…") {
                guard let self else { return "" }
                let address = self.emailField.text?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
                if self.profile?.email == nil || self.profile?.email != address { _ = try await APIClient.shared.saveIdentity(email: address, timeZone: self.timeZone) }
                try await APIClient.shared.saveEmail(enabled: emailToggle.toggle.isOn, content: self.emailContent)
                return emailToggle.toggle.isOn ? "Daily email saved." : "Daily email is off."
            }
        }, for: .touchUpInside)
        return block(title: "Email", group: group, action: save)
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
        test.addAction(UIAction { [weak self] _ in
            Task { @MainActor in
                guard let self else { return }
                do {
                    try await APIClient.shared.saveKindle(addresses: self.kindleAddresses, enabled: self.kindleSwitch.isOn, confirmed: self.confirmedSwitch.isOn)
                    let result = try await APIClient.shared.sendKindleTest()
                    self.status.text = "Sent to \(result.sent ?? self.kindleAddresses.count) Kindle devices."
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
        row.toggle.addAction(UIAction { [weak self] action in
            let toggle = action.sender as! UISwitch
            Task { @MainActor in
                do { toggle.isOn = try await NotificationManager.shared.setEnabled(toggle.isOn, hour: self?.deliveryHour ?? 5, timeZone: self?.timeZone ?? TimeZone.current.identifier); self?.status.text = toggle.isOn ? "On. Your reading will find you each morning." : "Off. This device will not be notified." }
                catch { toggle.isOn = false; self?.showError(error) }
            }
        }, for: .valueChanged)
        group.addRow(row)
        let test = RowButton(name: "Send a test notification")
        test.setAccessory("arrow.right", tint: Theme.muted)
        test.addAction(UIAction { [weak self] _ in
            Task { @MainActor in
                do { try await NotificationManager.shared.sendTest(); self?.status.text = "Test notification sent." }
                catch { self?.showError(error) }
            }
        }, for: .touchUpInside)
        group.addRow(test)
        return block(title: "Notifications", group: group)
    }

    private func bibleDownloadBlock(_ profile: Profile) -> UIView {
        let group = GroupView()
        let row = RowButton(name: "Bible text", note: "Nine complete editions", value: "Manage")
        row.addAction(UIAction { [weak self] _ in self?.openBibleDownloads(profile.translations) }, for: .touchUpInside); group.addRow(row)
        return block(title: "Read without a connection", group: group)
    }

    private func audioDownloadBlock() -> UIView {
        let group = GroupView(); let row = RowButton(name: "Today’s audio", note: "Today’s chapters stay on this device", value: "Manage"); group.addRow(row)
        row.addAction(UIAction { [weak self, weak row] _ in
            row?.valueLabel.text = "Downloading…"
            Task { @MainActor in
                do {
                    let payload = try await APIClient.shared.readings()
                    if DownloadManager.shared.hasAudio(payload.readings) {
                        try DownloadManager.shared.removeAudio(payload.readings)
                        row?.valueLabel.text = "Download"
                    } else {
                        try await DownloadManager.shared.downloadAudio(payload.readings)
                        row?.valueLabel.text = "Remove"
                    }
                }
                catch { row?.valueLabel.text = "Try again"; self?.showError(error) }
            }
        }, for: .touchUpInside)
        return block(title: "Today’s audio", group: group)
    }

    private func readingBlock(_ profile: Profile) -> UIView {
        let group = GroupView()
        let version = RowButton(name: "Bible version", value: profile.translations.first { $0.id == profile.translationPreference }?.shortName ?? profile.translationPreference.uppercased())
        version.setAccessory("chevron.down", tint: Theme.faint)
        version.addAction(UIAction { [weak self, weak version] _ in
            guard let self else { return }
            present(ChoiceSheetViewController(title: "Bible version", choices: profile.translations.map { ($0.id, "\($0.shortName) — \($0.name)") }, selected: profile.translationPreference) { choice in
                version?.valueLabel.text = choice.uppercased(); Task { try? await APIClient.shared.savePreference(translation: choice); NotificationCenter.default.post(name: .profileChanged, object: nil) }
            }, animated: false)
        }, for: .touchUpInside); group.addRow(version)
        let place = RowButton(name: "Starting chapters", note: profile.plan?.name, value: profile.lists.isEmpty ? "Unavailable" : "Adjust")
        place.isEnabled = !profile.lists.isEmpty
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

    private func openBibleDownloads(_ translations: [Translation]) {
        let sheet = SheetViewController(title: "Bible text")
        sheet.contentStack.addArrangedSubview(UILabel.label("Complete editions stay on this device and keep Scripture available without a connection.", font: Theme.ui(), color: Theme.muted, lines: 0))
        Task { @MainActor in
            do {
                let manifest = try await DownloadManager.shared.manifest()
                for (index, edition) in manifest.editions.enumerated() {
                    let name = translations.first { $0.id == edition.id }?.name ?? edition.id.uppercased()
                    let row = RowButton(name: name, note: String(format: "%.1f MB", Double(edition.compressedBytes) / 1_000_000), value: DownloadManager.shared.isDownloaded(edition.id) ? "Remove" : "Download")
                    row.addAction(UIAction { [weak self, weak row] _ in
                        Task { @MainActor in
                            do {
                                if DownloadManager.shared.isDownloaded(edition.id) { try DownloadManager.shared.remove(edition.id); row?.valueLabel.text = "Download" }
                                else { row?.valueLabel.text = "Downloading…"; try await DownloadManager.shared.download(edition); row?.valueLabel.text = "Remove" }
                            } catch { self?.showError(error); row?.valueLabel.text = "Try again" }
                        }
                    }, for: .touchUpInside)
                    if index > 0 { sheet.contentStack.addArrangedSubview(HairlineView()) }
                    sheet.contentStack.addArrangedSubview(row)
                }
            } catch { sheet.contentStack.addArrangedSubview(UILabel.label(error.localizedDescription, font: Theme.ui(), color: Theme.muted, lines: 0)) }
        }
        let done = ActionButton("Done"); done.addTarget(sheet, action: #selector(SheetViewController.close), for: .touchUpInside); sheet.footer.addArrangedSubview(done)
        present(sheet, animated: false)
    }

    private func save(_ button: UIButton?, working: String, operation: @escaping () async throws -> String) {
        button?.isEnabled = false; button?.setConfiguredTitle(working); status.text = nil
        Task { @MainActor in
            do { status.text = try await operation(); button?.setConfiguredTitle("Saved"); reload() }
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
                    row?.valueLabel.text = reference; row?.accessibilityValue = reference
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
