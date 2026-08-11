import UIKit

/// A tab in the header. Draws its own rule under the title from the title's
/// actual frame, so it stays put when the type scales.
private final class TabButton: UIButton {
    let underline = CALayer()
    var active = false {
        didSet {
            underline.isHidden = !active
            accessibilityTraits = active ? [.button, .selected] : .button
            setNeedsLayout()
        }
    }

    init(_ title: String) {
        super.init(frame: .zero)
        var configuration = UIButton.Configuration.plain()
        configuration.titleFont(Theme.ui(14))
        configuration.title = title
        configuration.contentInsets = NSDirectionalEdgeInsets(top: 0, leading: 9, bottom: 0, trailing: 9)
        self.configuration = configuration
        underline.isHidden = true
        layer.addSublayer(underline)
        heightAnchor.constraint(greaterThanOrEqualToConstant: 44).isActive = true
        registerForTraitChanges([UITraitUserInterfaceStyle.self, SurfaceTrait.self, UITraitPreferredContentSizeCategory.self]) { (button: TabButton, _: UITraitCollection) in
            button.setNeedsLayout()
        }
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        guard let label = titleLabel else { return }
        let box = label.convert(label.bounds, to: self)
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        underline.frame = CGRect(x: box.minX, y: box.maxY + 5, width: box.width, height: 1.5)
        underline.backgroundColor = Theme.ink.resolvedColor(with: traitCollection).cgColor
        CATransaction.commit()
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }
}

final class AppContainerViewController: UIViewController {
    enum Tab: Int { case today, about, preferences }

    private let header = UIView()
    private let wordmark = UILabel.label("Read the Bible", font: Theme.ui(15, weight: .semibold))
    private let content = UIView()
    private let progress = UIView()
    private let headerRule = UIView()
    private var progressWidth: NSLayoutConstraint!
    private let navButtons = [TabButton("Today"), TabButton("About"), TabButton("Preferences")]
    private var selected: Tab = .today
    private var current: UIViewController?
    private lazy var today = ReadingViewController()
    private lazy var about = AboutViewController()
    private lazy var preferences = PreferencesViewController()
    private let initialURL: URL?
    private var didBecomeActiveOnce = false
    private var chromeScrolled = false
    private var paintedTab: Tab?
    private var readingFraction: CGFloat = 0

    init(initialURL: URL? = nil) {
        self.initialURL = initialURL
        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = Theme.paper
        Theme.applyAppearance()
        configureHeader()
        if let initialURL { handle(url: initialURL) }
        else { show(.today) }
        NotificationCenter.default.addObserver(self, selector: #selector(refreshTheme), name: .themeChanged, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(refreshProfile(_:)), name: .profileChanged, object: nil)
        registerForTraitChanges([UITraitPreferredContentSizeCategory.self]) { (container: AppContainerViewController, _: UITraitCollection) in
            container.paintedTab = nil
            container.updateHeader()
        }
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        // The header is an overlay the reading passes under, so the room it
        // takes has to be handed to the children as safe area: it is what feeds
        // their adjustedContentInset and their scroll indicators.
        let room = max(0, header.bounds.height - view.safeAreaInsets.top)
        for child in children where child.additionalSafeAreaInsets.top != room {
            child.additionalSafeAreaInsets.top = room
        }
        progressWidth.constant = view.bounds.width * readingFraction
    }

    private func configureHeader() {
        header.backgroundColor = Theme.paper
        view.addSubview(header)
        header.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            header.topAnchor.constraint(equalTo: view.topAnchor),
            header.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            header.trailingAnchor.constraint(equalTo: view.trailingAnchor),
        ])

        for (index, button) in navButtons.enumerated() {
            button.tag = index
            button.addTarget(self, action: #selector(selectTab(_:)), for: .touchUpInside)
        }
        let nav = UIStackView.horizontal(navButtons, spacing: 4)
        nav.alignment = .center
        nav.distribution = .fillProportionally
        let row = UIStackView.horizontal([wordmark, UIView(), nav])
        row.alignment = .center
        header.addSubview(row)
        // The band is the status bar plus the 54pt row, the way .topbar is
        // env(safe-area-inset-top) plus --head. It stays: paper has to be under
        // the clock and the island at every scroll position, or the reading is
        // seen running around them. What answers the scroll is the rule.
        row.translatesAutoresizingMaskIntoConstraints = false
        let preferredHeight = row.heightAnchor.constraint(equalToConstant: 54)
        preferredHeight.priority = .defaultLow
        NSLayoutConstraint.activate([
            row.topAnchor.constraint(equalTo: header.safeAreaLayoutGuide.topAnchor),
            row.leadingAnchor.constraint(equalTo: header.leadingAnchor, constant: 22),
            row.trailingAnchor.constraint(equalTo: header.trailingAnchor, constant: -22),
            row.bottomAnchor.constraint(equalTo: header.bottomAnchor),
            row.heightAnchor.constraint(greaterThanOrEqualToConstant: 54),
            preferredHeight,
        ])

        headerRule.backgroundColor = Theme.rule
        headerRule.alpha = 0
        header.addSubview(headerRule)
        headerRule.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            headerRule.leadingAnchor.constraint(equalTo: header.leadingAnchor),
            headerRule.trailingAnchor.constraint(equalTo: header.trailingAnchor),
            headerRule.bottomAnchor.constraint(equalTo: header.bottomAnchor),
            headerRule.heightAnchor.constraint(equalToConstant: 1 / UIScreen.main.scale),
        ])

        progress.backgroundColor = Theme.ink
        progress.isHidden = true
        view.addSubview(progress)
        progress.translatesAutoresizingMaskIntoConstraints = false
        progressWidth = progress.widthAnchor.constraint(equalToConstant: 0)
        NSLayoutConstraint.activate([
            // The bottom edge of the band, over the hairline, the way the plan's
            // ledger fills its own rule. At the top of the screen it was cropped
            // by the display's corner radius and parked against the island.
            progress.bottomAnchor.constraint(equalTo: header.bottomAnchor),
            progress.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            progress.heightAnchor.constraint(equalToConstant: 2), progressWidth,
        ])

        content.backgroundColor = Theme.paper
        view.insertSubview(content, at: 0)
        content.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            // The reading runs to the top of the screen and passes under the
            // header; the room the header takes arrives as safe area instead.
            content.topAnchor.constraint(equalTo: view.topAnchor), content.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            content.trailingAnchor.constraint(equalTo: view.trailingAnchor), content.bottomAnchor.constraint(equalTo: view.bottomAnchor),
        ])
        updateHeader()
    }

    @objc private func selectTab(_ sender: UIButton) { show(Tab(rawValue: sender.tag) ?? .today) }

    func show(_ tab: Tab) {
        selected = tab
        let next: UIViewController = switch tab { case .today: today; case .about: about; case .preferences: preferences }
        let previous = current
        guard previous !== next else { updateHeader(); return }
        addChild(next)
        content.addSubview(next.view)
        next.view.pin(to: content)
        next.didMove(toParent: self)
        current = next
        // The reading line belongs to the reading. It used to follow the reader
        // onto About and Preferences and sit there at whatever fraction it held.
        progress.isHidden = tab != .today
        if tab != .today { setChrome(scrolled: false) }
        updateHeader(animated: view.window != nil)

        let detach = { [weak self] in
            guard let previous, previous !== self?.current else { return }
            previous.view.alpha = 1
            previous.willMove(toParent: nil)
            previous.view.removeFromSuperview()
            previous.removeFromParent()
        }
        // A tab is a change of subject, not a place being navigated to: it is a
        // dissolve rather than a push, and under reduced motion it is a cut.
        guard let previous, Theme.motion, view.window != nil else { detach(); return }
        content.layoutIfNeeded()
        next.view.alpha = 0
        UIView.animate(withDuration: 0.2, delay: 0, options: [.beginFromCurrentState, .curveEaseInOut]) {
            next.view.alpha = 1
            previous.view.alpha = 0
        } completion: { _ in detach() }
    }

    /// The tabs answer the change of subject the same way the pages under them
    /// do: the ink and the rule under the chosen one dissolve rather than snap
    /// while the two pages cross.
    private func updateHeader(animated: Bool = false) {
        guard paintedTab != selected else { return }
        paintedTab = selected
        for (index, button) in navButtons.enumerated() {
            let active = index == selected.rawValue
            let paint = {
                // Configured buttons ignore setTitleColor, so the inactive tabs
                // never dimmed.
                button.configuration?.baseForegroundColor = active ? Theme.ink : Theme.faint
                button.active = active
            }
            // Only the two that are actually swapping have anything to dissolve.
            guard animated, Theme.motion, button.active != active else { paint(); continue }
            UIView.transition(with: button, duration: 0.2, options: [.transitionCrossDissolve, .allowUserInteraction]) {
                paint()
                button.layoutIfNeeded()
            }
        }
    }

    func setReadingProgress(_ fraction: CGFloat) {
        progress.isHidden = selected != .today
        let clamped = min(1, max(0, fraction))
        guard clamped != readingFraction else { return }
        readingFraction = clamped
        progressWidth.constant = view.bounds.width * clamped
        guard Theme.motion, view.window != nil else { return }
        UIView.animate(withDuration: 0.1, delay: 0, options: [.beginFromCurrentState, .curveLinear]) {
            self.view.layoutIfNeeded()
        }
    }

    /// The band holds still; what tells the reader they have left the top of the
    /// page is the rule under it arriving. Swapping the colour read as a flick,
    /// so it is an alpha the eye can follow instead.
    func setChrome(scrolled: Bool) {
        guard scrolled != chromeScrolled else { return }
        chromeScrolled = scrolled
        let changes = { self.headerRule.alpha = scrolled ? 1 : 0 }
        guard Theme.motion, view.window != nil else { changes(); return }
        UIView.animate(withDuration: 0.22, delay: 0, options: [.beginFromCurrentState, .curveEaseInOut], animations: changes)
    }

    func handle(activity: NSUserActivity) {
        guard activity.activityType == NSUserActivityTypeBrowsingWeb, let url = activity.webpageURL else { return }
        handle(url: url)
    }

    func handle(url: URL) {
        if url.scheme == "readthebible" {
            let destination = url.host ?? url.path.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
            if destination == "about" { show(.about); return }
            if destination == "preferences" { show(.preferences); return }
            show(.today); return
        }
        let components = url.pathComponents
        guard let marker = components.firstIndex(of: "r"), components.indices.contains(marker + 1) else { show(.today); return }
        let readerID = components[marker + 1]
        let destination = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?
            .first(where: { $0.name == "to" })?.value
        today.cancelLoading()
        // The head-started bootstrap belongs to the reader whose cookie was on
        // the device when the scene connected. This is a different reader.
        APIClient.shared.takeEarlyBootstrap()?.cancel()
        APIClient.shared.cancelAllRequests()
        Task { @MainActor in
            do {
                try await APIClient.shared.restore(readerID: readerID)
                today.reload(reset: true)
                preferences.reload()
                if destination == "/about" { show(.about) }
                else if destination == "/preferences" { show(.preferences) }
                else { show(.today) }
            } catch { showError(error) }
        }
    }

    /// Coming back to the app is not a reason to throw the page away. Only a
    /// day that has rolled over, or a reading that has been sitting for a
    /// minute, is worth asking the server about — and the reload renders from
    /// the device first, so the reader never watches it blank.
    func refreshForActivation() {
        guard didBecomeActiveOnce else { didBecomeActiveOnce = true; return }
        guard selected == .today, today.needsRefresh else { return }
        today.reload()
    }

    /// Something about the profile changed under the reader — a plan, a
    /// preference. A note carrying `reset` means the *reader* changed: an
    /// address that was already taken restores that account onto this device,
    /// and the page on screen belongs to whoever held the cookie a moment ago,
    /// so it is thrown away rather than compared against the new one.
    @objc private func refreshProfile(_ note: Notification) {
        today.reload(reset: note.userInfo?["reset"] as? Bool ?? false)
        about.reload()
        preferences.reload()
    }

    @objc private func refreshTheme() {
        view.backgroundColor = Theme.paper
        header.backgroundColor = Theme.paper
        content.backgroundColor = Theme.paper
        wordmark.textColor = Theme.ink
        progress.backgroundColor = Theme.ink
        headerRule.backgroundColor = Theme.rule
        paintedTab = nil
        updateHeader()
    }
}
