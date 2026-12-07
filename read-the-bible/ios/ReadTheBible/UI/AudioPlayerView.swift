import UIKit

final class AudioPlayerView: UIView {
    var onClose: (() -> Void)?
    var onChooseChapter: (() -> Void)?
    var onChecklist: (() -> Void)?
    var showsChecklist = false { didSet { checklist.setHidden(!showsChecklist, animated: false) } }

    private let count = UILabel.label(font: Theme.ui(11), color: Theme.faint)
    private let reference = UILabel.label("Chapter", font: Theme.ui(48, weight: .semibold), lines: 2)
    private let context = UILabel.label("Today’s reading", font: Theme.ui(13), color: Theme.faint)
    private let slider = Scrubber()
    private let elapsed = UILabel.label("0:00", font: Theme.ui(11, tabular: true), color: Theme.faint)
    private let remaining = UILabel.label("−0:00", font: Theme.ui(11, tabular: true), color: Theme.faint)
    private let play = UIButton(type: .system)
    private let previous = UIButton(type: .system)
    private let nextButton = UIButton(type: .system)
    private let rate = UIButton(type: .system)
    private let credit = UILabel.label(font: Theme.ui(11), color: Theme.faint, lines: 2)
    private let checklist = UIButton(type: .system)
    private let grab = UIImpactFeedbackGenerator(style: .light)
    private let selection = UISelectionFeedbackGenerator()
    private var readings: [Reading] = []
    private var playbackRate: Float = 1
    private var duration: Double = 0
    private var dragging = false
    private var pulsing = false
    /// Which glyph the transport is wearing. A UIImage does not compare, and the
    /// state arrives many times over a chapter with nothing to change.
    private var showsPlayGlyph: Bool?

    override init(frame: CGRect) {
        super.init(frame: frame)
        let listening = UILabel.label("Listening", font: Theme.ui(14, weight: .semibold))
        let close = outlineButton(title: "Read", font: Theme.ui(14))
        close.configuration?.image = UIImage(systemName: "book.closed")
        close.configuration?.imagePadding = 7
        close.addAction(UIAction { [weak self] _ in self?.onClose?() }, for: .touchUpInside)
        checklist.configuration = close.configuration
        checklist.configuration?.title = "Checklist"
        checklist.configuration?.image = UIImage(systemName: "checklist")
        checklist.configuration?.imagePadding = 7
        checklist.isHidden = true
        checklist.addAction(UIAction { [weak self] _ in self?.onChecklist?() }, for: .touchUpInside)
        let head = UIStackView.horizontal([listening, UIView(), close, checklist], spacing: 7)
        head.alignment = .center
        let headContainer = UIView()
        headContainer.addSubview(head)
        head.pin(to: headContainer)
        let headRule = HairlineView()
        headContainer.addSubview(headRule)
        headRule.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            headContainer.heightAnchor.constraint(greaterThanOrEqualToConstant: 64),
            headRule.leadingAnchor.constraint(equalTo: headContainer.leadingAnchor),
            headRule.trailingAnchor.constraint(equalTo: headContainer.trailingAnchor),
            headRule.bottomAnchor.constraint(equalTo: headContainer.bottomAnchor),
        ])

        reference.adjustsFontSizeToFitWidth = true
        reference.minimumScaleFactor = 0.72
        reference.textAlignment = .center
        count.textAlignment = .center
        context.textAlignment = .center
        let chapter = UIStackView.vertical([count, reference, context], spacing: 4)
        chapter.alignment = .fill

        slider.minimumTrackTintColor = Theme.ink
        slider.maximumTrackTintColor = Theme.rule
        slider.isEnabled = false
        slider.accessibilityLabel = "Playback position"
        setThumb(grabbed: false)
        // The handle is ink baked into a bitmap, and a bitmap does not re-resolve
        // itself the way a colour does. It is redrawn when the surface changes.
        registerForTraitChanges([UITraitUserInterfaceStyle.self, SurfaceTrait.self]) { (view: AudioPlayerView, _: UITraitCollection) in
            view.slider.minimumTrackTintColor = Theme.ink
            view.slider.maximumTrackTintColor = Theme.rule
            view.setThumb(grabbed: view.dragging)
        }
        slider.addTarget(self, action: #selector(sliderDown), for: .touchDown)
        slider.addTarget(self, action: #selector(sliderChanged), for: .valueChanged)
        slider.addTarget(self, action: #selector(sliderUp), for: [.touchUpInside, .touchUpOutside, .touchCancel])
        let times = UIStackView.horizontal([elapsed, UIView(), remaining])
        let timeline = UIStackView.vertical([slider, times], spacing: 0)
        let now = UIStackView.vertical([chapter, timeline], spacing: 0)
        now.setCustomSpacing(40, after: chapter)
        let nowContainer = UIView()
        nowContainer.addSubview(now)
        now.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            now.leadingAnchor.constraint(equalTo: nowContainer.leadingAnchor),
            now.trailingAnchor.constraint(equalTo: nowContainer.trailingAnchor),
            now.centerYAnchor.constraint(equalTo: nowContainer.centerYAnchor),
            now.topAnchor.constraint(greaterThanOrEqualTo: nowContainer.topAnchor, constant: 24),
            now.bottomAnchor.constraint(lessThanOrEqualTo: nowContainer.bottomAnchor, constant: -24),
        ])

        previous.setImage(UIImage(systemName: "backward.end.fill"), for: .normal)
        nextButton.setImage(UIImage(systemName: "forward.end.fill"), for: .normal)
        previous.accessibilityLabel = "Previous chapter"
        nextButton.accessibilityLabel = "Next chapter"
        let back = transportButton("gobackward.15", label: "Back 15 seconds")
        let forward = transportButton("goforward.15", label: "Forward 15 seconds")
        configureTransport(previous, size: 22)
        configureTransport(nextButton, size: 22)
        configureTransport(play, size: 31)
        play.setImage(UIImage(systemName: "pause.fill"), for: .normal)
        showsPlayGlyph = false
        play.accessibilityLabel = "Pause"
        play.backgroundColor = Theme.ink
        play.tintColor = Theme.paper
        play.layer.cornerRadius = 39
        NSLayoutConstraint.activate([
            play.widthAnchor.constraint(equalToConstant: 78),
            play.heightAnchor.constraint(equalToConstant: 78),
        ])
        previous.addAction(UIAction { [weak self] _ in self?.selection.selectionChanged(); AudioPlayer.shared.previousChapter() }, for: .touchUpInside)
        nextButton.addAction(UIAction { [weak self] _ in self?.selection.selectionChanged(); AudioPlayer.shared.nextChapter() }, for: .touchUpInside)
        back.addAction(UIAction { _ in AudioPlayer.shared.seek(by: -15) }, for: .touchUpInside)
        forward.addAction(UIAction { _ in AudioPlayer.shared.seek(by: 15) }, for: .touchUpInside)
        play.addAction(UIAction { [weak self] _ in self?.selection.selectionChanged(); AudioPlayer.shared.toggle() }, for: .touchUpInside)
        let transport = UIStackView.horizontal([previous, back, play, forward, nextButton], spacing: 10)
        transport.distribution = .equalCentering
        transport.alignment = .center
        transport.heightAnchor.constraint(greaterThanOrEqualToConstant: 78).isActive = true

        rate.setTitleColor(Theme.muted, for: .normal)
        rate.titleLabel?.font = Theme.ui(11)
        rate.showsMenuAsPrimaryAction = true
        apply(rate: playbackRate)
        let options = UIStackView.horizontal([credit, UIView(), rate], spacing: 12)
        options.alignment = .center
        options.heightAnchor.constraint(greaterThanOrEqualToConstant: 42).isActive = true

        let chapters = outlineButton(title: "Choose chapter", font: Theme.ui(14, weight: .semibold))
        chapters.configuration?.image = UIImage(systemName: "music.note.list")
        chapters.configuration?.imagePadding = 8
        chapters.configuration?.background.cornerRadius = 11
        chapters.heightAnchor.constraint(greaterThanOrEqualToConstant: 52).isActive = true
        chapters.addAction(UIAction { [weak self] _ in self?.onChooseChapter?() }, for: .touchUpInside)

        let stack = UIStackView.vertical([headContainer, nowContainer, transport, options, chapters], spacing: 0)
        stack.setCustomSpacing(24, after: transport)
        addSubview(stack)
        stack.pin(to: self)

        AudioPlayer.shared.onTime = { [weak self] current, total in
            guard let self else { return }
            self.duration = total
            self.slider.isEnabled = true
            guard !self.dragging else { return }
            self.slider.value = Float(current / total)
            self.paint(current)
        }
        AudioPlayer.shared.onState = { [weak self] state in self?.render(state) }
        AudioPlayer.shared.onChapter = { [weak self] chapter in
            guard let self else { return }
            self.duration = 0
            self.slider.isEnabled = false
            self.slider.value = 0
            self.paint(0)
            self.show(chapter, at: AudioPlayer.shared.currentIndex)
        }
    }

    func configure(readings: [Reading], startingAt index: Int) {
        self.readings = readings
        duration = 0
        slider.isEnabled = false
        slider.value = 0
        paint(0)
        if readings.indices.contains(index) { show(readings[index], at: index) }
    }

    // The panel is told which chapter is playing, never asked to guess: the
    // index comes from the queue that started it or from the player itself.
    private func show(_ chapter: Reading, at index: Int) {
        // The chapter turning under a listener is the one thing on this screen
        // that changes on its own, so it changes the way words do elsewhere.
        reference.setText(chapter.reference)
        count.setText("\(index + 1) OF \(readings.count)")
        context.setText(chapter.trackName ?? chapter.listName)
        credit.setText(chapter.audio.map { audio in
            [audio.translationName, audio.reader.map { "Read by \($0)" }].compactMap { $0 }.joined(separator: " · ")
        })
        previous.isEnabled = readings[..<max(0, min(index, readings.count))].contains { $0.audio != nil }
        nextButton.isEnabled = readings[min(index + 1, readings.count)...].contains { $0.audio != nil }
    }

    private func render(_ state: AudioPlayer.State) {
        let stopped = state == .paused
        // The pulse first: stopping it takes every animation off this button,
        // which would take the glyph's own dissolve with it.
        if state == .buffering { startPulse() } else { stopPulse() }
        guard showsPlayGlyph != stopped else { return }
        showsPlayGlyph = stopped
        let apply = { self.play.setImage(UIImage(systemName: stopped ? "play.fill" : "pause.fill"), for: .normal) }
        if Theme.motion, !pulsing, window != nil {
            UIView.transition(with: play, duration: 0.18, options: [.transitionCrossDissolve, .allowUserInteraction], animations: apply)
        } else {
            apply()
        }
        play.accessibilityLabel = stopped ? "Play" : "Pause"
    }

    // Buffering is the same glyph, dimmed and breathing: the chapter has not
    // stopped, it is only waiting for the network.
    private func startPulse() {
        guard !pulsing else { return }
        pulsing = true
        guard !UIAccessibility.isReduceMotionEnabled else { play.alpha = 0.5; return }
        UIView.animate(withDuration: 0.75, delay: 0, options: [.repeat, .autoreverse, .allowUserInteraction, .curveEaseInOut]) {
            self.play.alpha = 0.42
        }
    }

    private func stopPulse() {
        guard pulsing else { return }
        pulsing = false
        play.layer.removeAllAnimations()
        play.alpha = 1
    }

    private func transportButton(_ symbol: String, label: String) -> UIButton {
        let button = UIButton(type: .system)
        button.setImage(UIImage(systemName: symbol), for: .normal)
        button.accessibilityLabel = label
        configureTransport(button, size: 20)
        return button
    }

    private func configureTransport(_ button: UIButton, size: CGFloat) {
        button.tintColor = Theme.ink
        button.setPreferredSymbolConfiguration(UIImage.SymbolConfiguration(pointSize: size, weight: .regular), forImageIn: .normal)
        button.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            button.widthAnchor.constraint(greaterThanOrEqualToConstant: 44),
            button.heightAnchor.constraint(greaterThanOrEqualToConstant: 44),
        ])
    }

    // UIButton.Configuration drops titleLabel?.font, so the type ladder has to
    // arrive on the title itself or the panel reverts to system sans.
    private func outlineButton(title: String, font: UIFont) -> UIButton {
        let button = UIButton(type: .system)
        button.configuration = .plain()
        var attributes = AttributeContainer()
        attributes.font = font
        button.configuration?.attributedTitle = AttributedString(title, attributes: attributes)
        button.configuration?.baseForegroundColor = Theme.ink
        button.configuration?.background.strokeColor = Theme.rule
        button.configuration?.background.strokeWidth = 1
        button.configuration?.background.cornerRadius = 17
        button.configuration?.contentInsets = NSDirectionalEdgeInsets(top: 0, leading: 13, bottom: 0, trailing: 13)
        button.heightAnchor.constraint(greaterThanOrEqualToConstant: 34).isActive = true
        return button
    }

    private func paint(_ current: Double) {
        elapsed.text = Self.time(current)
        remaining.text = "−\(Self.time(max(0, duration - current)))"
    }

    // A chapter is streamed. What follows the finger is the handle and the two
    // times; the seek itself is committed once, when the finger lifts.
    @objc private func sliderDown() {
        guard slider.isEnabled else { return }
        dragging = true
        grab.impactOccurred()
        grab.prepare()
        setThumb(grabbed: true, animated: true)
    }

    @objc private func sliderChanged() {
        paint(Double(slider.value) * duration)
        // A keyboard or VoiceOver adjustment has no drag to wait for.
        if !dragging { AudioPlayer.shared.seek(to: Double(slider.value)) }
    }

    @objc private func sliderUp() {
        guard dragging else { return }
        dragging = false
        setThumb(grabbed: false, animated: true)
        AudioPlayer.shared.seek(to: Double(slider.value))
        grab.impactOccurred()
    }

    private func setThumb(grabbed: Bool, animated: Bool = false) {
        var rendered: UIImage?
        traitCollection.performAsCurrent { rendered = Self.thumb(grabbed ? 20 : 14) }
        let thumb = rendered
        let apply = { [slider] in
            slider.trackHeight = grabbed ? 9 : 5
            slider.setThumbImage(thumb, for: .normal)
            slider.setThumbImage(thumb, for: .highlighted)
            slider.layoutIfNeeded()
        }
        guard animated, !UIAccessibility.isReduceMotionEnabled else { apply(); return }
        UIView.transition(with: slider, duration: 0.16, options: [.transitionCrossDissolve, .allowUserInteraction], animations: apply)
    }

    private func apply(rate value: Float) {
        playbackRate = value
        let title = "\(value.formatted(.number.precision(.fractionLength(0...2))))× speed"
        rate.setTitle(title, for: .normal)
        rate.accessibilityLabel = "Playback speed, \(title). Press to change."
        rate.menu = UIMenu(children: [0.75, 1, 1.25, 1.5, 1.75, 2].map { option in
            UIAction(
                title: "\(option.formatted(.number.precision(.fractionLength(0...2))))× speed",
                state: option == value ? .on : .off
            ) { [weak self] _ in self?.apply(rate: option) }
        })
        AudioPlayer.shared.setRate(value)
    }

    private static func time(_ seconds: Double) -> String {
        let whole = max(0, Int(seconds.rounded(.down)))
        return "\(whole / 60):\(String(format: "%02d", whole % 60))"
    }

    private static func thumb(_ size: CGFloat) -> UIImage? {
        let renderer = UIGraphicsImageRenderer(size: CGSize(width: size, height: size))
        return renderer.image { context in
            Theme.ink.setFill()
            context.cgContext.fillEllipse(in: CGRect(x: 1, y: 1, width: size - 2, height: size - 2))
        }
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }
}

// The track grows with the handle, the way a native player answers a grab.
private final class Scrubber: UISlider {
    var trackHeight: CGFloat = 5 { didSet { setNeedsLayout() } }

    override func trackRect(forBounds bounds: CGRect) -> CGRect {
        CGRect(x: 0, y: ((bounds.height - trackHeight) / 2).rounded(), width: bounds.width, height: trackHeight)
    }
}
