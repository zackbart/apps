import Foundation
import CryptoKit

struct OfflineManifest: Codable { let schema: Int; let editions: [OfflineEdition] }
struct OfflineEdition: Codable { let id: String; let schema: Int; let hash: String; let url: String; let compressedBytes: Int; let expandedBytes: Int; let books: Int; let chapters: Int; let verses: Int }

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

    func download(_ edition: OfflineEdition) async throws {
        // The address comes off the manifest, which comes off the network: it is
        // not ours to promise is a URL.
        guard let source = APIClient.shared.absoluteURL(for: edition.url) else { throw APIError.invalidResponse }
        let (temporary, response) = try await URLSession.shared.download(from: source)
        guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw APIError.invalidResponse }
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
            guard let chapters = books[reading.bookCode] as? [Any], chapters.indices.contains(reading.chapter - 1),
                  let rows = chapters[reading.chapter - 1] as? [[Any]] else { throw APIError.invalidResponse }
            let verses = try rows.map { row -> Verse in
                guard row.count == 2, let number = row[0] as? Int, let text = row[1] as? String else { throw APIError.invalidResponse }
                return Verse(verse: number, text: text)
            }
            return Reading(listId: reading.listId, listName: reading.listName, listLength: reading.listLength,
                           planId: reading.planId, trackId: reading.trackId, trackName: reading.trackName,
                           position: reading.position, reference: reading.reference, bookCode: reading.bookCode,
                           chapter: reading.chapter, verses: verses, audio: nil)
        }
        return ReadingsPayload(date: base.date, dateLabel: base.dateLabel, rewindAvailable: base.rewindAvailable,
                               translation: translation, readings: readings, plan: base.plan,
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

    func downloadAudio(_ readings: [Reading]) async throws {
        let audioRoot = root.appending(path: "audio")
        try? FileManager.default.createDirectory(at: audioRoot, withIntermediateDirectories: true)
        for reading in readings {
            guard let audio = reading.audio, let url = APIClient.shared.absoluteURL(for: audio.assetUrl ?? audio.url) else { continue }
            let destination = audioRoot.appending(path: "\(audio.translation)-\(reading.bookCode)-\(reading.chapter).mp3")
            if FileManager.default.fileExists(atPath: destination.path) { continue }
            let (temporary, response) = try await URLSession.shared.download(from: url)
            guard (response as? HTTPURLResponse)?.statusCode == 200 else { continue }
            try FileManager.default.moveItem(at: temporary, to: destination)
        }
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
}
