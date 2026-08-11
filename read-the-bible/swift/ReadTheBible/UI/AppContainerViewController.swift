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
    private var chromeHidden = false
    private var chromeScrolled = false
    private var paintedTab: Tab?

    init(initialURL: URL? = nil) {
        self.initialURL = initialURL
        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = Theme.paper
        configureHeader()
        if let initialURL { handle(url: initialURL) }
        else { show(.today) }
        NotificationCenter.default.addObserver(self, selector: #selector(refreshTheme), name: .themeChanged, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(refreshProfile), name: .profileChanged, object: nil)
        registerForTraitChanges([UITraitPreferredContentSizeCategory.self]) { (container: AppContainerViewController, _: UITraitCollection) in
            container.paintedTab = nil
            container.updateHeader()
        }
        Theme.applyAppearance()
    }

    private func configureHeader() {
        header.backgroundColor = Theme.paper
        view.addSubview(header)
        header.translatesAutoresizingMaskIntoConstraints = false
        let preferredHeight = header.heightAnchor.constraint(equalToConstant: 54)
        preferredHeight.priority = .defaultLow
        NSLayoutConstraint.activate([
            header.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            header.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            header.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            header.heightAnchor.constraint(greaterThanOrEqualToConstant: 54),
            preferredHeight,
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
        row.pin(to: header, insets: UIEdgeInsets(top: 0, left: 22, bottom: 0, right: 22))

        progress.backgroundColor = Theme.ink
        progress.isHidden = true
        view.addSubview(progress)
        progress.translatesAutoresizingMaskIntoConstraints = false
        progressWidth = progress.widthAnchor.constraint(equalToConstant: 0)
        NSLayoutConstraint.activate([
            progress.topAnchor.constraint(equalTo: view.topAnchor), progress.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            progress.heightAnchor.constraint(equalToConstant: 2), progressWidth,
        ])

        headerRule.backgroundColor = .clear
        header.addSubview(headerRule)
        headerRule.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            headerRule.leadingAnchor.constraint(equalTo: header.leadingAnchor),
            headerRule.trailingAnchor.constraint(equalTo: header.trailingAnchor),
            headerRule.bottomAnchor.constraint(equalTo: header.bottomAnchor),
            headerRule.heightAnchor.constraint(equalToConstant: 1 / UIScreen.main.scale),
        ])

        content.backgroundColor = Theme.paper
        view.addSubview(content)
        content.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            content.topAnchor.constraint(equalTo: header.bottomAnchor), content.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            content.trailingAnchor.constraint(equalTo: view.trailingAnchor), content.bottomAnchor.constraint(equalTo: view.bottomAnchor),
        ])
        updateHeader()
    }

    @objc private func selectTab(_ sender: UIButton) { show(Tab(rawValue: sender.tag) ?? .today) }

    func show(_ tab: Tab) {
        selected = tab
        current?.willMove(toParent: nil)
        current?.view.removeFromSuperview()
        current?.removeFromParent()
        let next: UIViewController = switch tab { case .today: today; case .about: about; case .preferences: preferences }
        addChild(next)
        content.addSubview(next.view)
        next.view.pin(to: content)
        next.didMove(toParent: self)
        current = next
        // The reading line belongs to the reading. It used to follow the reader
        // onto About and Preferences and sit there at whatever fraction it held.
        progress.isHidden = tab != .today
        if tab != .today { setChrome(hidden: false, scrolled: false) }
        updateHeader()
    }

    private func updateHeader() {
        guard paintedTab != selected else { return }
        paintedTab = selected
        for (index, button) in navButtons.enumerated() {
            let active = index == selected.rawValue
            // Configured buttons ignore setTitleColor, so the inactive tabs
            // never dimmed.
            button.configuration?.baseForegroundColor = active ? Theme.ink : Theme.faint
            button.active = active
        }
    }

    func setReadingProgress(_ fraction: CGFloat) {
        progress.isHidden = selected != .today
        progressWidth.constant = view.bounds.width * min(1, max(0, fraction))
    }

    func setChrome(hidden: Bool, scrolled: Bool) {
        if scrolled != chromeScrolled {
            chromeScrolled = scrolled
            headerRule.backgroundColor = scrolled ? Theme.rule : .clear
        }
        guard hidden != chromeHidden else { return }
        chromeHidden = hidden
        let changes = {
            self.header.transform = hidden ? CGAffineTransform(translationX: 0, y: -(self.header.bounds.height + 4)) : .identity
        }
        if UIAccessibility.isReduceMotionEnabled { changes() }
        else { UIView.animate(withDuration: 0.3, delay: 0, options: [.beginFromCurrentState, .curveEaseOut], animations: changes) }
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
        APIClient.shared.cancelAllRequests()
        Task { @MainActor in
            do {
                try await APIClient.shared.restore(readerID: readerID)
                today.reload()
                preferences.reload()
                if destination == "/about" { show(.about) }
                else if destination == "/preferences" { show(.preferences) }
                else { show(.today) }
            } catch { showError(error) }
        }
    }

    func refreshForActivation() {
        guard didBecomeActiveOnce else { didBecomeActiveOnce = true; return }
        if selected == .today { today.reload() }
    }

    @objc private func refreshProfile() {
        today.reload()
        about.reload()
        preferences.reload()
    }

    @objc private func refreshTheme() {
        view.backgroundColor = Theme.paper
        header.backgroundColor = Theme.paper
        content.backgroundColor = Theme.paper
        wordmark.textColor = Theme.ink
        progress.backgroundColor = Theme.ink
        headerRule.backgroundColor = chromeScrolled ? Theme.rule : .clear
        paintedTab = nil
        updateHeader()
    }
}
