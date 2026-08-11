import AVFoundation
import MediaPlayer
import UIKit

final class AudioPlayer: NSObject {
    static let shared = AudioPlayer()
    private var player: AVPlayer?
    private var timeObserver: Any?
    private var chapters: [Reading] = []
    private var chapterIndex = 0
    var onProgress: ((Double) -> Void)?
    var onTime: ((Double, Double) -> Void)?
    var onState: ((Bool) -> Void)?
    var onChapter: ((Reading) -> Void)?

    var isPlaying: Bool { player?.rate ?? 0 > 0 }
    var currentIndex: Int { chapterIndex }
    var chapterCount: Int { chapters.count }

    func play(_ chapter: AudioChapter) {
        chapters = []
        start(chapter)
    }

    func play(_ readings: [Reading], startingAt index: Int) {
        chapters = readings
        chapterIndex = index
        playCurrentChapter()
    }

    private func playCurrentChapter() {
        guard chapters.indices.contains(chapterIndex), let audio = chapters[chapterIndex].audio else { return }
        onChapter?(chapters[chapterIndex])
        start(audio, localURL: DownloadManager.shared.audioURL(for: chapters[chapterIndex]))
    }

    private func start(_ chapter: AudioChapter, localURL: URL? = nil) {
        guard let url = localURL ?? APIClient.shared.absoluteURL(for: chapter.assetUrl ?? chapter.url) else { return }
        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .spokenAudio)
        try? AVAudioSession.sharedInstance().setActive(true)
        clearPlayer()
        let player = AVPlayer(url: url)
        self.player = player
        timeObserver = player.addPeriodicTimeObserver(forInterval: CMTime(seconds: 0.5, preferredTimescale: 600), queue: .main) { [weak self] time in
            guard let duration = self?.player?.currentItem?.duration.seconds, duration.isFinite, duration > 0 else { return }
            self?.onProgress?(time.seconds / duration)
            self?.onTime?(time.seconds, duration)
            MPNowPlayingInfoCenter.default().nowPlayingInfo?[MPNowPlayingInfoPropertyElapsedPlaybackTime] = time.seconds
            MPNowPlayingInfoCenter.default().nowPlayingInfo?[MPMediaItemPropertyPlaybackDuration] = duration
        }
        NotificationCenter.default.addObserver(self, selector: #selector(itemEnded), name: .AVPlayerItemDidPlayToEndTime, object: player.currentItem)
        player.play()
        onState?(true)
        configureRemoteCommands()
        updateNowPlaying(chapter)
    }

    @objc private func itemEnded() {
        guard !chapters.isEmpty else { stop(); return }
        var candidate = chapterIndex + 1
        while chapters.indices.contains(candidate), chapters[candidate].audio == nil { candidate += 1 }
        guard chapters.indices.contains(candidate) else { stop(); return }
        chapterIndex = candidate
        playCurrentChapter()
    }

    func toggle() {
        guard let player else { return }
        if isPlaying { player.pause() } else { player.play() }
        onState?(isPlaying)
    }

    func seek(by seconds: Double) {
        guard let player else { return }
        player.seek(to: CMTime(seconds: max(0, player.currentTime().seconds + seconds), preferredTimescale: 600))
    }

    func seek(to fraction: Double) {
        guard let duration = player?.currentItem?.duration.seconds, duration.isFinite else { return }
        player?.seek(to: CMTime(seconds: max(0, min(duration, duration * fraction)), preferredTimescale: 600))
    }

    func previousChapter() {
        guard !chapters.isEmpty else { return }
        var candidate = chapterIndex - 1
        while chapters.indices.contains(candidate), chapters[candidate].audio == nil { candidate -= 1 }
        guard chapters.indices.contains(candidate) else { return }
        chapterIndex = candidate
        playCurrentChapter()
    }

    func nextChapter() {
        guard !chapters.isEmpty else { return }
        var candidate = chapterIndex + 1
        while chapters.indices.contains(candidate), chapters[candidate].audio == nil { candidate += 1 }
        guard chapters.indices.contains(candidate) else { return }
        chapterIndex = candidate
        playCurrentChapter()
    }

    func setRate(_ rate: Float) {
        player?.defaultRate = rate
        if isPlaying { player?.rate = rate }
        MPNowPlayingInfoCenter.default().nowPlayingInfo?[MPNowPlayingInfoPropertyPlaybackRate] = rate
    }

    func stop() {
        chapters = []
        clearPlayer()
        onState?(false)
    }

    private func clearPlayer() {
        NotificationCenter.default.removeObserver(self, name: .AVPlayerItemDidPlayToEndTime, object: player?.currentItem)
        if let timeObserver { player?.removeTimeObserver(timeObserver) }
        timeObserver = nil
        player?.pause()
        player = nil
        MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
    }

    private func updateNowPlaying(_ chapter: AudioChapter) {
        let reference = chapters.indices.contains(chapterIndex) ? chapters[chapterIndex].reference : "Read the Bible"
        MPNowPlayingInfoCenter.default().nowPlayingInfo = [
            MPMediaItemPropertyTitle: reference,
            MPMediaItemPropertyAlbumTitle: "Today’s reading",
            MPMediaItemPropertyArtist: chapter.reader ?? chapter.translationName,
            MPNowPlayingInfoPropertyPlaybackRate: player?.rate ?? 1,
        ]
    }

    private func configureRemoteCommands() {
        let commands = MPRemoteCommandCenter.shared()
        commands.playCommand.removeTarget(nil)
        commands.pauseCommand.removeTarget(nil)
        commands.nextTrackCommand.removeTarget(nil)
        commands.previousTrackCommand.removeTarget(nil)
        commands.playCommand.addTarget { [weak self] _ in self?.player?.play(); self?.onState?(true); return .success }
        commands.pauseCommand.addTarget { [weak self] _ in self?.player?.pause(); self?.onState?(false); return .success }
        commands.nextTrackCommand.addTarget { [weak self] _ in self?.nextChapter(); return .success }
        commands.previousTrackCommand.addTarget { [weak self] _ in self?.previousChapter(); return .success }
    }
}

final class AudioBar: UIView {
    let reference = UILabel.label(font: Theme.ui(12, weight: .medium))
    private let play = UIButton(type: .system)
    private let progress = UIProgressView(progressViewStyle: .bar)

    override init(frame: CGRect) {
        super.init(frame: frame)
        backgroundColor = Theme.paper
        layer.borderColor = Theme.rule.cgColor
        layer.borderWidth = 1 / UIScreen.main.scale
        layer.cornerRadius = 18
        layer.cornerCurve = .continuous
        play.setImage(UIImage(systemName: "pause.fill"), for: .normal)
        play.tintColor = Theme.ink
        let back = button("gobackward.15") { AudioPlayer.shared.seek(by: -15) }
        let forward = button("goforward.15") { AudioPlayer.shared.seek(by: 15) }
        let close = button("xmark") { AudioPlayer.shared.stop(); self.removeFromSuperview() }
        let row = UIStackView.horizontal([back, play, reference, UIView(), forward, close], spacing: 14)
        row.alignment = .center
        addSubview(row)
        addSubview(progress)
        row.translatesAutoresizingMaskIntoConstraints = false
        progress.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            row.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 14), row.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -14),
            row.topAnchor.constraint(equalTo: topAnchor, constant: 8), row.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -9),
            progress.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 18), progress.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -18),
            progress.bottomAnchor.constraint(equalTo: bottomAnchor), heightAnchor.constraint(equalToConstant: 58),
        ])
        play.addAction(UIAction { _ in AudioPlayer.shared.toggle() }, for: .touchUpInside)
        AudioPlayer.shared.onProgress = { [weak self] value in self?.progress.progress = Float(value) }
        AudioPlayer.shared.onState = { [weak self] playing in self?.play.setImage(UIImage(systemName: playing ? "pause.fill" : "play.fill"), for: .normal) }
        AudioPlayer.shared.onChapter = { [weak self] chapter in self?.reference.text = chapter.reference }
    }

    private func button(_ image: String, action: @escaping () -> Void) -> UIButton {
        let button = UIButton(type: .system)
        button.setImage(UIImage(systemName: image), for: .normal)
        button.tintColor = Theme.ink
        button.addAction(UIAction { _ in action() }, for: .touchUpInside)
        return button
    }
    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }
}
