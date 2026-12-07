import AVFoundation
import MediaPlayer
import UIKit

final class AudioPlayer: NSObject {
    // What the transport shows follows the player, never the tap that asked for it.
    enum State { case paused, playing, buffering }

    static let shared = AudioPlayer()
    private var player: AVPlayer?
    private var timeObserver: Any?
    private var statusObservation: NSKeyValueObservation?
    private var durationObservation: NSKeyValueObservation?
    private var chapters: [Reading] = []
    private var chapterIndex = 0
    private var playbackRate: Float = 1
    private var nowPlaying: [String: Any] = [:]
    var onTime: ((Double, Double) -> Void)?
    var onState: ((State) -> Void)?
    var onChapter: ((Reading) -> Void)?

    var isPlaying: Bool { player?.timeControlStatus == .playing }
    var state: State { Self.state(for: player?.timeControlStatus) }
    var currentIndex: Int { chapterIndex }
    var chapterCount: Int { chapters.count }
    var hasPrevious: Bool { playable(from: chapterIndex - 1, step: -1) != nil }
    var hasNext: Bool { playable(from: chapterIndex + 1, step: 1) != nil }

    private override init() {
        super.init()
        let center = NotificationCenter.default
        let session = AVAudioSession.sharedInstance()
        center.addObserver(self, selector: #selector(sessionInterrupted), name: AVAudioSession.interruptionNotification, object: session)
        center.addObserver(self, selector: #selector(routeChanged), name: AVAudioSession.routeChangeNotification, object: session)
        configureRemoteCommands()
    }

    func play(_ readings: [Reading], startingAt index: Int) {
        Analytics.track("audio_started", ["chapters": readings.count])
        chapters = readings
        chapterIndex = index
        playCurrentChapter()
    }

    private func playCurrentChapter() {
        guard chapters.indices.contains(chapterIndex), let audio = chapters[chapterIndex].audio else { return }
        onChapter?(chapters[chapterIndex])
        start(audio, localURL: DownloadManager.shared.audioURL(for: chapters[chapterIndex]))
    }

    private func start(_ chapter: AudioChapter, localURL: URL?) {
        guard let url = localURL ?? APIClient.shared.absoluteURL(for: chapter.assetUrl ?? chapter.url) else { return }
        Self.sessionQueue.async {
            try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .spokenAudio)
            try? AVAudioSession.sharedInstance().setActive(true)
        }
        clearPlayer()
        let item = AVPlayerItem(url: url)
        let player = AVPlayer(playerItem: item)
        player.defaultRate = playbackRate
        self.player = player
        // Twice a second, for the panel's scrubber and its two clocks. The lock
        // screen is not on this path: it extrapolates from the rate and the
        // elapsed time it was last handed, so writing to it at this cadence
        // would only be the same answer, computed again.
        timeObserver = player.addPeriodicTimeObserver(forInterval: CMTime(seconds: 0.5, preferredTimescale: 600), queue: .main) { [weak self] _ in
            self?.publishTime()
        }
        statusObservation = player.observe(\.timeControlStatus, options: [.initial, .new]) { [weak self] _, _ in
            self?.publishState()
        }
        // The scrubber stays inert until there is a duration to scrub against —
        // and so does the lock screen's own scrubber.
        durationObservation = item.observe(\.duration, options: [.initial, .new]) { [weak self] _, _ in
            self?.publishTime()
            self?.pushNowPlaying()
        }
        NotificationCenter.default.addObserver(self, selector: #selector(itemEnded), name: .AVPlayerItemDidPlayToEndTime, object: item)
        updateNowPlaying(chapter)
        player.play()
    }

    @objc private func itemEnded() {
        guard let next = playable(from: chapterIndex + 1, step: 1) else { stop(); return }
        chapterIndex = next
        playCurrentChapter()
    }

    func toggle() {
        guard let player else { return }
        if player.timeControlStatus == .paused { player.play() } else { player.pause() }
    }

    func seek(by seconds: Double) {
        guard let player else { return }
        seek(toSeconds: player.currentTime().seconds + seconds)
    }

    func seek(to fraction: Double) {
        guard let duration = duration() else { return }
        seek(toSeconds: duration * fraction)
    }

    func seek(toSeconds seconds: Double) {
        guard let player else { return }
        let target = max(0, min(duration() ?? seconds, seconds))
        guard target.isFinite else { return }
        player.seek(to: CMTime(seconds: target, preferredTimescale: 600), toleranceBefore: .zero, toleranceAfter: .zero) { [weak self] _ in
            self?.publishTime()
            self?.pushNowPlaying()
        }
    }

    func previousChapter() {
        guard let previous = playable(from: chapterIndex - 1, step: -1) else { return }
        chapterIndex = previous
        playCurrentChapter()
    }

    func nextChapter() {
        guard let next = playable(from: chapterIndex + 1, step: 1) else { return }
        chapterIndex = next
        playCurrentChapter()
    }

    func setRate(_ rate: Float) {
        playbackRate = rate
        // defaultRate is what play() restores after a pause, an interruption or
        // a lock-screen tap; rate alone would be forgotten by the next resume.
        player?.defaultRate = rate
        if isPlaying { player?.rate = rate }
        guard !nowPlaying.isEmpty else { return }
        nowPlaying[MPNowPlayingInfoPropertyDefaultPlaybackRate] = rate
        pushNowPlaying()
    }

    func stop() {
        chapters = []
        chapterIndex = 0
        clearPlayer()
        // On hardware, deactivating a live session stalls the calling thread
        // for as long as the route takes to wind down — hundreds of
        // milliseconds the reader would spend staring at a frozen Read tap.
        // The simulator hides this entirely. One serial queue keeps the
        // deactivate/activate order intact across a fast Read–Listen toggle.
        Self.sessionQueue.async {
            try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        }
        publishState()
    }

    private static let sessionQueue = DispatchQueue(label: "nyc.readthebible.audio-session")

    private func clearPlayer() {
        NotificationCenter.default.removeObserver(self, name: .AVPlayerItemDidPlayToEndTime, object: player?.currentItem)
        if let timeObserver { player?.removeTimeObserver(timeObserver) }
        timeObserver = nil
        statusObservation = nil
        durationObservation = nil
        player?.pause()
        player = nil
        nowPlaying = [:]
        MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
    }

    private func playable(from start: Int, step: Int) -> Int? {
        var candidate = start
        while chapters.indices.contains(candidate) {
            if chapters[candidate].audio != nil { return candidate }
            candidate += step
        }
        return nil
    }

    private func duration() -> Double? {
        guard let seconds = player?.currentItem?.duration.seconds, seconds.isFinite, seconds > 0 else { return nil }
        return seconds
    }

    private static func state(for status: AVPlayer.TimeControlStatus?) -> State {
        switch status {
        case .playing: .playing
        case .waitingToPlayAtSpecifiedRate: .buffering
        default: .paused
        }
    }

    private func publishState() {
        guard Thread.isMainThread else { DispatchQueue.main.async { [weak self] in self?.publishState() }; return }
        onState?(state)
        pushNowPlaying()
    }

    /// The in-app panel only: the scrubber and the two clocks.
    private func publishTime() {
        guard Thread.isMainThread else { DispatchQueue.main.async { [weak self] in self?.publishTime() }; return }
        guard let player, let duration = duration() else { return }
        onTime?(max(0, player.currentTime().seconds), duration)
    }

    /// The lock screen and Control Centre. Sent when something they cannot work
    /// out for themselves changes — the chapter, the state, a seek, the rate —
    /// and never on a timer: between those, the rate and the elapsed time they
    /// were last given are enough for them to run their own clock.
    private func pushNowPlaying() {
        guard Thread.isMainThread else { DispatchQueue.main.async { [weak self] in self?.pushNowPlaying() }; return }
        guard !nowPlaying.isEmpty, let player else { return }
        if let duration = duration() {
            nowPlaying[MPMediaItemPropertyPlaybackDuration] = duration
            nowPlaying[MPNowPlayingInfoPropertyElapsedPlaybackTime] = max(0, player.currentTime().seconds)
        }
        nowPlaying[MPNowPlayingInfoPropertyPlaybackRate] = player.rate
        MPNowPlayingInfoCenter.default().nowPlayingInfo = nowPlaying
    }

    @objc private func sessionInterrupted(_ note: Notification) {
        guard let raw = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
              let type = AVAudioSession.InterruptionType(rawValue: raw) else { return }
        DispatchQueue.main.async { [weak self] in
            guard let self, let player = self.player else { return }
            switch type {
            case .began:
                player.pause()
            case .ended:
                let raw = note.userInfo?[AVAudioSessionInterruptionOptionKey] as? UInt ?? 0
                guard AVAudioSession.InterruptionOptions(rawValue: raw).contains(.shouldResume) else { return }
                Self.sessionQueue.async { try? AVAudioSession.sharedInstance().setActive(true) }
                player.play()
            @unknown default:
                break
            }
        }
    }

    @objc private func routeChanged(_ note: Notification) {
        // Headphones out is a request for silence, not for the room to hear it.
        guard let raw = note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt,
              AVAudioSession.RouteChangeReason(rawValue: raw) == .oldDeviceUnavailable else { return }
        DispatchQueue.main.async { [weak self] in self?.player?.pause() }
    }

    private func updateNowPlaying(_ chapter: AudioChapter) {
        let reference = chapters.indices.contains(chapterIndex) ? chapters[chapterIndex].reference : "Read the Bible"
        nowPlaying = [
            MPMediaItemPropertyTitle: reference,
            MPMediaItemPropertyAlbumTitle: "Today’s reading",
            MPMediaItemPropertyArtist: chapter.reader ?? chapter.translationName,
            MPNowPlayingInfoPropertyPlaybackRate: player?.rate ?? 0,
            MPNowPlayingInfoPropertyDefaultPlaybackRate: playbackRate,
        ]
        pushNowPlaying()
        let commands = MPRemoteCommandCenter.shared()
        commands.previousTrackCommand.isEnabled = hasPrevious
        commands.nextTrackCommand.isEnabled = hasNext
    }

    private func configureRemoteCommands() {
        let commands = MPRemoteCommandCenter.shared()
        commands.playCommand.addTarget { [weak self] _ in
            guard let player = self?.player else { return .noSuchContent }
            player.play()
            return .success
        }
        commands.pauseCommand.addTarget { [weak self] _ in
            guard let player = self?.player else { return .noSuchContent }
            player.pause()
            return .success
        }
        commands.togglePlayPauseCommand.addTarget { [weak self] _ in
            guard self?.player != nil else { return .noSuchContent }
            self?.toggle()
            return .success
        }
        commands.nextTrackCommand.addTarget { [weak self] _ in
            guard let self, self.hasNext else { return .noSuchContent }
            self.nextChapter()
            return .success
        }
        commands.previousTrackCommand.addTarget { [weak self] _ in
            guard let self, self.hasPrevious else { return .noSuchContent }
            self.previousChapter()
            return .success
        }
        commands.skipBackwardCommand.preferredIntervals = [15]
        commands.skipForwardCommand.preferredIntervals = [15]
        commands.skipBackwardCommand.addTarget { [weak self] event in
            guard let self, self.player != nil else { return .noSuchContent }
            self.seek(by: -((event as? MPSkipIntervalCommandEvent)?.interval ?? 15))
            return .success
        }
        commands.skipForwardCommand.addTarget { [weak self] event in
            guard let self, self.player != nil else { return .noSuchContent }
            self.seek(by: (event as? MPSkipIntervalCommandEvent)?.interval ?? 15)
            return .success
        }
        commands.changePlaybackPositionCommand.addTarget { [weak self] event in
            guard let self, self.player != nil, let event = event as? MPChangePlaybackPositionCommandEvent else { return .noSuchContent }
            self.seek(toSeconds: event.positionTime)
            return .success
        }
    }
}
