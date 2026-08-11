import UIKit

final class AudioPlayerView: UIView {
    var onClose: (() -> Void)?
    var onChooseChapter: (() -> Void)?

    private let count = UILabel.label(font: Theme.ui(11), color: Theme.faint)
    private let reference = UILabel.label("Chapter", font: Theme.ui(48, weight: .semibold), lines: 2)
    private let context = UILabel.label("Today’s reading", font: Theme.ui(13), color: Theme.faint)
    private let slider = UISlider()
    private let elapsed = UILabel.label("0:00", font: Theme.ui(11), color: Theme.faint)
    private let remaining = UILabel.label("−0:00", font: Theme.ui(11), color: Theme.faint)
    private let play = UIButton(type: .system)
    private let previous = UIButton(type: .system)
    private let nextButton = UIButton(type: .system)
    private let rate = UIButton(type: .system)
    private let credit = UILabel.label(font: Theme.ui(11), color: Theme.faint, lines: 2)
    private var readings: [Reading] = []
    private var playbackRate: Float = 1
    private var dragging = false

    override init(frame: CGRect) {
        super.init(frame: frame)
        let listening = UILabel.label("Listening", font: Theme.ui(13, weight: .semibold))
        let close = outlineButton(title: "Read")
        close.configuration?.image = UIImage(systemName: "book.closed")
        close.configuration?.imagePadding = 7
        close.addAction(UIAction { [weak self] _ in self?.onClose?() }, for: .touchUpInside)
        let head = UIStackView.horizontal([listening, UIView(), close])
        head.alignment = .center
        let headContainer = UIView()
        headContainer.addSubview(head)
        head.pin(to: headContainer)
        let headRule = HairlineView()
        headContainer.addSubview(headRule)
        headRule.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            headContainer.heightAnchor.constraint(equalToConstant: 64),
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
        slider.setThumbImage(Self.thumb(), for: .normal)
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
        let back = transportButton("gobackward.15")
        let forward = transportButton("goforward.15")
        configureTransport(previous, size: 22)
        configureTransport(nextButton, size: 22)
        configureTransport(play, size: 31)
        play.setImage(UIImage(systemName: "pause.fill"), for: .normal)
        play.backgroundColor = Theme.ink
        play.tintColor = Theme.paper
        play.layer.cornerRadius = 39
        NSLayoutConstraint.activate([
            play.widthAnchor.constraint(equalToConstant: 78),
            play.heightAnchor.constraint(equalToConstant: 78),
        ])
        previous.addAction(UIAction { _ in AudioPlayer.shared.previousChapter() }, for: .touchUpInside)
        nextButton.addAction(UIAction { _ in AudioPlayer.shared.nextChapter() }, for: .touchUpInside)
        back.addAction(UIAction { _ in AudioPlayer.shared.seek(by: -15) }, for: .touchUpInside)
        forward.addAction(UIAction { _ in AudioPlayer.shared.seek(by: 15) }, for: .touchUpInside)
        play.addAction(UIAction { _ in AudioPlayer.shared.toggle() }, for: .touchUpInside)
        let transport = UIStackView.horizontal([previous, back, play, forward, nextButton], spacing: 10)
        transport.distribution = .equalCentering
        transport.alignment = .center
        transport.heightAnchor.constraint(equalToConstant: 78).isActive = true

        rate.setTitle("1× speed", for: .normal)
        rate.setTitleColor(Theme.muted, for: .normal)
        rate.titleLabel?.font = Theme.ui(11)
        rate.addAction(UIAction { [weak self] _ in self?.cycleRate() }, for: .touchUpInside)
        let options = UIStackView.horizontal([credit, UIView(), rate], spacing: 12)
        options.alignment = .center
        options.heightAnchor.constraint(equalToConstant: 42).isActive = true

        let chapters = outlineButton(title: "Choose chapter")
        chapters.configuration?.image = UIImage(systemName: "music.note.list")
        chapters.configuration?.imagePadding = 8
        chapters.configuration?.background.cornerRadius = 11
        chapters.heightAnchor.constraint(equalToConstant: 52).isActive = true
        chapters.addAction(UIAction { [weak self] _ in self?.onChooseChapter?() }, for: .touchUpInside)

        let stack = UIStackView.vertical([headContainer, nowContainer, transport, options, chapters], spacing: 0)
        stack.setCustomSpacing(24, after: transport)
        addSubview(stack)
        stack.pin(to: self)

        AudioPlayer.shared.onTime = { [weak self] current, duration in
            guard let self else { return }
            if !self.dragging { self.slider.value = Float(current / duration) }
            self.elapsed.text = Self.time(current)
            self.remaining.text = "−\(Self.time(max(0, duration - current)))"
        }
        AudioPlayer.shared.onState = { [weak self] playing in
            self?.play.setImage(UIImage(systemName: playing ? "pause.fill" : "play.fill"), for: .normal)
        }
        AudioPlayer.shared.onChapter = { [weak self] chapter in self?.show(chapter) }
    }

    func configure(readings: [Reading], startingAt index: Int) {
        self.readings = readings
        if readings.indices.contains(index) { show(readings[index]) }
    }

    private func show(_ chapter: Reading) {
        reference.text = chapter.reference
        let index = readings.firstIndex(where: { $0.reference == chapter.reference && $0.trackId == chapter.trackId }) ?? AudioPlayer.shared.currentIndex
        count.text = "\(index + 1) OF \(readings.count)"
        context.text = chapter.trackName ?? chapter.listName
        credit.text = chapter.audio.map { audio in
            [audio.translationName, audio.reader.map { "Read by \($0)" }].compactMap { $0 }.joined(separator: " · ")
        }
        previous.isEnabled = index > 0
        nextButton.isEnabled = index + 1 < readings.count
    }

    private func transportButton(_ symbol: String) -> UIButton {
        let button = UIButton(type: .system)
        button.setImage(UIImage(systemName: symbol), for: .normal)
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

    private func outlineButton(title: String) -> UIButton {
        let button = UIButton(type: .system)
        button.configuration = .plain()
        button.configuration?.title = title
        button.configuration?.baseForegroundColor = Theme.ink
        button.configuration?.background.strokeColor = Theme.rule
        button.configuration?.background.strokeWidth = 1
        button.configuration?.background.cornerRadius = 17
        button.configuration?.contentInsets = NSDirectionalEdgeInsets(top: 0, leading: 13, bottom: 0, trailing: 13)
        button.heightAnchor.constraint(greaterThanOrEqualToConstant: 34).isActive = true
        return button
    }

    @objc private func sliderDown() { dragging = true }
    @objc private func sliderChanged() {
        guard dragging else { return }
        AudioPlayer.shared.seek(to: Double(slider.value))
    }
    @objc private func sliderUp() { dragging = false; AudioPlayer.shared.seek(to: Double(slider.value)) }

    private func cycleRate() {
        let rates: [Float] = [1, 1.25, 1.5, 1.75, 2, 0.75]
        let index = rates.firstIndex(of: playbackRate) ?? 0
        playbackRate = rates[(index + 1) % rates.count]
        rate.setTitle("\(playbackRate.formatted(.number.precision(.fractionLength(0...2))))× speed", for: .normal)
        AudioPlayer.shared.setRate(playbackRate)
    }

    private static func time(_ seconds: Double) -> String {
        let whole = max(0, Int(seconds.rounded(.down)))
        return "\(whole / 60):\(String(format: "%02d", whole % 60))"
    }

    private static func thumb() -> UIImage? {
        let renderer = UIGraphicsImageRenderer(size: CGSize(width: 14, height: 14))
        return renderer.image { context in Theme.ink.setFill(); context.cgContext.fillEllipse(in: CGRect(x: 1, y: 1, width: 12, height: 12)) }
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }
}
