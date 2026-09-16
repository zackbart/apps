import CryptoKit
import Foundation
import QuartzCore

struct OfflineManifest: Codable { let schema: Int; let editions: [OfflineEdition] }
struct OfflineEdition: Codable { let id: String; let schema: Int; let hash: String; let url: String; let compressedBytes: Int; let expandedBytes: Int; let books: Int; let chapters: Int; let verses: Int }

/// What a running download is doing. Only the first has a length to show; the
/// last two are the seconds after the bytes land, when the file is checked and
/// put away, and the reader should not be told the line has stopped moving.
enum DownloadStage: Equatable {
    case downloading(Double)
    case verifying
    case installing

    /// How far along, or nil while the work has no measure.
    var fraction: Double? {
        if case .downloading(let value) = self { return value }
        return nil
    }

    var note: String {
        switch self {
        case .downloading(let value): "Downloading · \(Int((value * 100).rounded()))%"
        case .verifying: "Checking the download…"
        case .installing: "Putting it on this device…"
        }
    }
}

extension Notification.Name {
    /// Something started, moved, finished, or failed. Any screen showing a
    /// download state re-reads `DownloadManager.shared` when this arrives.
    static let downloadsChanged = Notification.Name("downloadsChanged")
}

final class DownloadManager {
    static let shared = DownloadManager()
    private let root: URL
    /// A whole Bible is 30MB of JSON behind a gzip stream, and an offline day
    /// asks for ten chapters of it. Expanding the corpus once per reading is
    /// nine expansions too many, so the last one stays until the edition on
    /// disk is a different one.
    private let corpusLock = NSLock()
    private var corpusID: String?
    private var corpusStamp: Date?
    private var corpusBooks: [String: Any]?

    /// Work in flight and the last thing that went wrong, keyed by what is being
    /// fetched. They live here rather than in the sheet that started them: a
    /// thirty-megabyte download must survive the sheet closing over it, and the
    /// screen behind has to be able to say that one is running.
    /// Read and written on the main thread only.
    private(set) var running: [String: DownloadStage] = [:]
    private(set) var failures: [String: String] = [:]
    private var tasks: [String: Task<Void, Never>] = [:]

    static func bibleKey(_ id: String) -> String { "bible:\(id)" }
    static let audioKey = "audio:today"

    private init() {
        root = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appending(path: "Downloads")
        try? FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        var mutableRoot = root
        try? mutableRoot.setResourceValues(values)
    }

    func manifest() async throws -> OfflineManifest {
        let url = APIClient.shared.absoluteURL(for: "/offline/manifest.json")!
        let (data, response) = try await URLSession.shared.data(from: url)
        guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw APIError.invalidResponse }
        return try JSONDecoder().decode(OfflineManifest.self, from: data)
    }

    func isDownloaded(_ id: String) -> Bool {
        let file = root.appending(path: "\(id).json.gz")
        let receipt = root.appending(path: "\(id).receipt.json")
        guard FileManager.default.fileExists(atPath: file.path),
              let data = try? Data(contentsOf: receipt),
              let edition = try? JSONDecoder().decode(OfflineEdition.self, from: data) else { return false }
        return edition.id == id && edition.schema == 1
    }

    /// `onStage` is called on the main thread, often, for as long as the bytes
    /// are moving; the caller may paint from it directly.
    func download(_ edition: OfflineEdition, onStage: ((DownloadStage) -> Void)? = nil) async throws {
        // The address comes off the manifest, which comes off the network: it is
        // not ours to promise is a URL.
        guard let source = APIClient.shared.absoluteURL(for: edition.url) else { throw APIError.invalidResponse }
        let reporter = onStage.map { report in
            DownloadProgressReporter(expected: Int64(edition.compressedBytes)) { fraction in report(.downloading(fraction)) }
        }
        let (temporary, response) = try await URLSession.shared.download(from: source, delegate: reporter)
        guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw APIError.invalidResponse }
        try Task.checkCancellation()
        onMain { onStage?(.verifying) }
        let compressed = try Data(contentsOf: temporary)
        try await Task.detached(priority: .userInitiated) {
            guard compressed.count == edition.compressedBytes else { throw APIError.server("The downloaded Bible was incomplete. Try again.") }
            let digest = SHA256.hash(data: compressed).map { String(format: "%02x", $0) }.joined()
            guard digest == edition.hash else { throw APIError.server("The downloaded Bible did not pass its integrity check. Try again.") }
            var decompressionError: NSError?
            guard let expanded = BRSDecompressGzip(compressed, &decompressionError),
                  let root = try JSONSerialization.jsonObject(with: expanded) as? [String: Any],
                  root["schema"] as? Int == edition.schema,
                  root["translation"] as? String == edition.id,
                  root["books"] is [String: Any] else {
                throw decompressionError ?? APIError.invalidResponse
            }
        }.value
        try Task.checkCancellation()
        onMain { onStage?(.installing) }
        let destination = root.appending(path: "\(edition.id).json.gz")
        forgetCorpus(edition.id)
        try? FileManager.default.removeItem(at: destination)
        try compressed.write(to: destination, options: .atomic)
        let receipt = try JSONEncoder().encode(edition)
        try receipt.write(to: root.appending(path: "\(edition.id).receipt.json"), options: .atomic)
    }

    func remove(_ id: String) throws {
        forgetCorpus(id)
        let file = root.appending(path: "\(id).json.gz")
        let receipt = root.appending(path: "\(id).receipt.json")
        if FileManager.default.fileExists(atPath: file.path) { try FileManager.default.removeItem(at: file) }
        if FileManager.default.fileExists(atPath: receipt.path) { try FileManager.default.removeItem(at: receipt) }
    }

    func offlinePayload(from base: ReadingsPayload, translation id: String) throws -> ReadingsPayload {
        guard let translation = TranslationCatalog.all.first(where: { $0.id == id }) else { throw APIError.invalidResponse }
        let books = try expandedBooks(id)
        let readings = try base.readings.map { reading -> Reading in
            let sources = reading.sources ?? [SourceSlice(bookCode: reading.bookCode, chapter: reading.chapter,
                                                         fromVerse: nil, toVerse: nil, edition: nil)]
            let verses = try sources.flatMap { source -> [Verse] in
                guard let chapters = books[source.storageCode] as? [Any], chapters.indices.contains(source.chapter - 1),
                      let rows = chapters[source.chapter - 1] as? [[Any]] else { throw APIError.invalidResponse }
                let verses = try rows.map { row -> Verse in
                    guard row.count == 2, let number = row[0] as? Int, let text = row[1] as? String else { throw APIError.invalidResponse }
                    return Verse(verse: number, text: text)
                }.filter { source.contains($0.verse) }
                guard !verses.isEmpty else { throw APIError.invalidResponse }
                return verses
            }
            return Reading(listId: reading.listId, listName: reading.listName, listLength: reading.listLength,
                           planId: reading.planId, trackId: reading.trackId, trackName: reading.trackName,
                           position: reading.position, reference: reading.reference, bookCode: reading.bookCode,
                           chapter: reading.chapter, verses: verses, audio: nil,
                           sources: reading.sources, editionName: reading.editionName)
        }
        return ReadingsPayload(date: base.date, dateLabel: base.dateLabel, rewindAvailable: base.rewindAvailable,
                               translation: translation, readings: readings, plan: base.plan,
                               checklist: base.checklist,
                               planRevision: base.planRevision, planStates: base.planStates, history: base.history,
                               finale: base.finale, delivery: base.delivery)
    }

    /// The books of an edition, expanded from the gzip on disk and then held.
    /// The file's modification date is the key alongside the id, so a re-download
    /// of the same edition is not answered with the old corpus.
    private func expandedBooks(_ id: String) throws -> [String: Any] {
        let file = root.appending(path: "\(id).json.gz")
        let stamp = (try? file.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate
        corpusLock.lock()
        if corpusID == id, corpusStamp == stamp, let books = corpusBooks {
            corpusLock.unlock()
            return books
        }
        corpusLock.unlock()

        let compressed = try Data(contentsOf: file)
        var decompressionError: NSError?
        guard let data = BRSDecompressGzip(compressed, &decompressionError),
              let corpus = try JSONSerialization.jsonObject(with: data) as? [String: Any],
              corpus["schema"] as? Int == 1,
              corpus["translation"] as? String == id,
              let books = corpus["books"] as? [String: Any] else {
            throw decompressionError ?? APIError.invalidResponse
        }
        corpusLock.lock()
        corpusID = id
        corpusStamp = stamp
        corpusBooks = books
        corpusLock.unlock()
        return books
    }

    private func forgetCorpus(_ id: String) {
        corpusLock.lock()
        if corpusID == id { corpusID = nil; corpusStamp = nil; corpusBooks = nil }
        corpusLock.unlock()
    }

    /// Ten chapters arrive one at a time and none of them announces its length
    /// up front, so the day's progress is chapters done plus however far into
    /// the current one the bytes have reached.
    func downloadAudio(_ readings: [Reading], onStage: ((DownloadStage) -> Void)? = nil) async throws {
        let audioRoot = root.appending(path: "audio")
        try? FileManager.default.createDirectory(at: audioRoot, withIntermediateDirectories: true)
        let wanted = readings.filter { $0.audio != nil }
        let outstanding = wanted.filter { audioURL(for: $0) == nil }
        guard !outstanding.isEmpty else { return }
        let total = Double(outstanding.count)
        var done = 0.0
        var failed = 0
        onMain { onStage?(.downloading(0)) }
        for reading in outstanding {
            try Task.checkCancellation()
            guard let audio = reading.audio, let url = APIClient.shared.absoluteURL(for: audio.assetUrl ?? audio.url) else { continue }
            let destination = audioRoot.appending(path: "\(audio.translation)-\(reading.bookCode)-\(reading.chapter).mp3")
            if FileManager.default.fileExists(atPath: destination.path) { done += 1; continue }
            let settled = done
            let reporter = onStage.map { report in
                DownloadProgressReporter(expected: 0) { fraction in report(.downloading((settled + fraction) / total)) }
            }
            let (temporary, response) = try await URLSession.shared.download(from: url, delegate: reporter)
            done += 1
            onMain { onStage?(.downloading(done / total)) }
            guard (response as? HTTPURLResponse)?.statusCode == 200 else { failed += 1; continue }
            try? FileManager.default.removeItem(at: destination)
            try FileManager.default.moveItem(at: temporary, to: destination)
        }
        // Silence about a chapter that never arrived would read on the row as a
        // finished download of a day that cannot be listened to.
        if failed > 0 { throw APIError.server("\(failed) of \(outstanding.count) chapters could not be downloaded. Try again.") }
    }

    /// How much of today is already on the device: chapters held, chapters with
    /// audio at all, and what they take up.
    func audioStatus(_ readings: [Reading]) -> (held: Int, total: Int, bytes: Int) {
        let wanted = readings.filter { $0.audio != nil }
        let held = wanted.compactMap { audioURL(for: $0) }
        let bytes = held.reduce(0) { $0 + fileSize($1) }
        return (held.count, wanted.count, bytes)
    }

    func audioURL(for reading: Reading) -> URL? {
        guard let audio = reading.audio else { return nil }
        let file = root.appending(path: "audio/\(audio.translation)-\(reading.bookCode)-\(reading.chapter).mp3")
        return FileManager.default.fileExists(atPath: file.path) ? file : nil
    }

    func removeAudio(_ readings: [Reading]) throws {
        for reading in readings {
            guard let audio = reading.audio else { continue }
            let file = root.appending(path: "audio/\(audio.translation)-\(reading.bookCode)-\(reading.chapter).mp3")
            if FileManager.default.fileExists(atPath: file.path) { try FileManager.default.removeItem(at: file) }
        }
    }

    func hasAudio(_ readings: [Reading]) -> Bool {
        let available = readings.filter { $0.audio != nil }
        return !available.isEmpty && available.allSatisfy { audioURL(for: $0) != nil }
    }

    // MARK: What is on the device

    /// The receipts of every edition that is really here, in no order.
    func installedEditions() -> [OfflineEdition] {
        let names = (try? FileManager.default.contentsOfDirectory(atPath: root.path)) ?? []
        return names.compactMap { name in
            guard name.hasSuffix(".receipt.json"),
                  let data = try? Data(contentsOf: root.appending(path: name)),
                  let edition = try? JSONDecoder().decode(OfflineEdition.self, from: data),
                  isDownloaded(edition.id) else { return nil }
            return edition
        }
    }

    func installedEdition(_ id: String) -> OfflineEdition? {
        guard isDownloaded(id), let data = try? Data(contentsOf: root.appending(path: "\(id).receipt.json")) else { return nil }
        return try? JSONDecoder().decode(OfflineEdition.self, from: data)
    }

    /// Every byte this app has put on the device on purpose — text and audio.
    func storageUsed() -> Int {
        guard let walk = FileManager.default.enumerator(at: root, includingPropertiesForKeys: [.fileSizeKey]) else { return 0 }
        return walk.reduce(0) { total, item in total + ((item as? URL).map(fileSize) ?? 0) }
    }

    private func fileSize(_ url: URL) -> Int {
        (try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
    }

    /// One megabyte reading, the web's: a decimal below ten, whole above it.
    static func megabytes(_ bytes: Int) -> String {
        let value = Double(bytes) / 1_000_000
        return value < 10 ? String(format: "%.1f MB", value) : "\(Int(value.rounded())) MB"
    }

    // MARK: Work in flight

    /// Starts a download, or does nothing if that one is already running. The
    /// task belongs to the manager, so the caller can walk away from it.
    @MainActor func startBible(_ edition: OfflineEdition) {
        run(Self.bibleKey(edition.id)) { stage in try await self.download(edition, onStage: stage) }
    }

    @MainActor func startAudio(_ readings: [Reading]) {
        run(Self.audioKey) { stage in try await self.downloadAudio(readings, onStage: stage) }
    }

    @MainActor func stage(for key: String) -> DownloadStage? { running[key] }
    @MainActor func failure(for key: String) -> String? { failures[key] }

    /// A cancelled download is not a failed one: it leaves no message behind.
    @MainActor func cancel(_ key: String) {
        tasks[key]?.cancel()
    }

    @MainActor func clearFailure(_ key: String) {
        guard failures.removeValue(forKey: key) != nil else { return }
        announce()
    }

    @MainActor private func run(_ key: String, _ work: @escaping (@escaping (DownloadStage) -> Void) async throws -> Void) {
        guard tasks[key] == nil else { return }
        failures[key] = nil
        running[key] = .downloading(0)
        announce()
        tasks[key] = Task { @MainActor in
            var message: String?
            do { try await work { stage in
                guard self.running[key] != nil, self.running[key] != stage else { return }
                self.running[key] = stage
                self.announce()
            } } catch {
                // A cancel is the reader's own doing and needs no explaining.
                let cancelled = error is CancellationError || (error as? URLError)?.code == .cancelled
                if !cancelled { message = error.localizedDescription }
            }
            self.tasks[key] = nil
            self.running[key] = nil
            self.failures[key] = message
            self.announce()
        }
    }

    @MainActor private func announce() {
        NotificationCenter.default.post(name: .downloadsChanged, object: nil)
    }

    /// Progress arrives on the session's own queue; every caller of `onStage`
    /// paints, so it is handed over on the main thread and nowhere else.
    private func onMain(_ work: @escaping () -> Void) {
        if Thread.isMainThread { work() } else { DispatchQueue.main.async(execute: work) }
    }
}

/// The per-task delegate that turns a download into a moving line. It reports
/// on the main thread and only when the line would visibly move: a thirty-
/// megabyte body arrives in a couple of thousand chunks, and a repaint for
/// each one is two thousand repaints of the same two pixels.
private final class DownloadProgressReporter: NSObject, URLSessionDownloadDelegate {
    private let expected: Int64
    private let report: (Double) -> Void
    private var lastFraction = -1.0
    private var lastAt = 0.0

    init(expected: Int64, report: @escaping (Double) -> Void) {
        self.expected = expected
        self.report = report
    }

    func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didWriteData bytesWritten: Int64,
                    totalBytesWritten: Int64, totalBytesExpectedToWrite: Int64) {
        let total = totalBytesExpectedToWrite > 0 ? totalBytesExpectedToWrite : expected
        guard total > 0 else { return }
        let fraction = min(1, max(0, Double(totalBytesWritten) / Double(total)))
        let now = CACurrentMediaTime()
        // Twenty a second at the very most, and never for a line that would not
        // move: a fast connection otherwise reports several hundred times.
        let worth = fraction - lastFraction >= 0.004 && now - lastAt >= 0.05
        guard worth || fraction >= 1 else { return }
        lastFraction = fraction
        lastAt = now
        DispatchQueue.main.async { self.report(fraction) }
    }

    /// Unused: the async form of `download` hands the file back to its caller
    /// rather than to a delegate. Required to be a download delegate at all.
    func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didFinishDownloadingTo location: URL) {}
}
