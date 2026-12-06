import CryptoKit
import Foundation

struct EngineStorage: Sendable {
    typealias Manifest = [String: String]

    enum Preparation: Equatable {
        case fresh
        case alreadyMoved
        case moved
        case failed(String)
    }

    enum Retirement: Equatable {
        case nothing
        case removed
        case changedSinceMove
        case failed(String)
    }

    static let movedDirectories = ["Vault", "State"]

    let shared: URL
    let local: URL

    var live: URL { local.appendingPathComponent("Engine", isDirectory: true) }
    var staging: URL { local.appendingPathComponent("Engine.moving", isDirectory: true) }
    var data: URL { live.appendingPathComponent("Vault", isDirectory: true) }
    var state: URL { live.appendingPathComponent("State", isDirectory: true) }
    private var manifestFile: URL { local.appendingPathComponent("moved-from-app-group.json") }
    private var retireApproval: URL { local.appendingPathComponent("retire-app-group-copy") }
    private var files: FileManager { .default }

    func prepare() -> Preparation {
        if files.fileExists(atPath: live.path) { return .alreadyMoved }
        do {
            try ensureDirectory(local)
            try removeIfPresent(staging)
            try ensureDirectory(staging)
            let source = try Self.manifest(of: shared)
            for name in Self.movedDirectories {
                let from = shared.appendingPathComponent(name, isDirectory: true)
                let to = staging.appendingPathComponent(name, isDirectory: true)
                if files.fileExists(atPath: from.path) {
                    try files.copyItem(at: from, to: to)
                } else {
                    try ensureDirectory(to)
                }
            }
            guard try Self.manifest(of: staging) == source else {
                throw DaemonError.failed("The copied files didn’t match the originals.")
            }
            try JSONEncoder().encode(source).write(to: manifestFile, options: [.atomic, .completeFileProtection])
            Self.protect(staging)
            try files.moveItem(at: staging, to: live)
            return source.isEmpty ? .fresh : .moved
        } catch {
            try? files.removeItem(at: staging)
            return .failed(error.localizedDescription)
        }
    }

    func retireSharedCopy() -> Retirement {
        guard files.fileExists(atPath: live.path) else { return .nothing }
        do {
            let leftovers = Self.movedDirectories
                .map { shared.appendingPathComponent($0, isDirectory: true) }
                .filter { files.fileExists(atPath: $0.path) }
            guard !leftovers.isEmpty else {
                try removeIfPresent(retireApproval)
                return .nothing
            }
            if !files.fileExists(atPath: retireApproval.path) {
                let saved = (try? JSONDecoder().decode(Manifest.self, from: Data(contentsOf: manifestFile))) ?? [:]
                guard try Self.manifest(of: shared) == saved else { return .changedSinceMove }
                try Data().write(to: retireApproval, options: [.atomic, .completeFileProtection])
            }
            for directory in leftovers { try removeIfPresent(directory) }
            try removeIfPresent(retireApproval)
            return .removed
        } catch {
            return .failed(error.localizedDescription)
        }
    }

    static func manifest(of root: URL) throws -> Manifest {
        var manifest: Manifest = [:]
        for name in movedDirectories {
            let directory = root.appendingPathComponent(name, isDirectory: true)
            guard FileManager.default.fileExists(atPath: directory.path) else { continue }
            guard let entries = FileManager.default.enumerator(at: directory, includingPropertiesForKeys: [.isRegularFileKey, .isSymbolicLinkKey], errorHandler: { _, _ in false }) else {
                throw DaemonError.failed("Deadbolt couldn’t read \(name).")
            }
            for case let entry as URL in entries {
                let kind = try entry.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey])
                if kind.isSymbolicLink == true { throw DaemonError.failed("Deadbolt found an unexpected link in \(name).") }
                guard kind.isRegularFile == true else { continue }
                let relative = name + "/" + entry.standardizedFileURL.path.dropFirst(directory.standardizedFileURL.path.count + 1)
                manifest[relative] = try digest(of: entry)
            }
        }
        return manifest
    }

    private static func digest(of file: URL) throws -> String {
        let handle = try FileHandle(forReadingFrom: file)
        defer { try? handle.close() }
        var hash = SHA256()
        var size = 0
        while let chunk = try handle.read(upToCount: 1 << 20), !chunk.isEmpty {
            hash.update(data: chunk)
            size += chunk.count
        }
        return "\(size):" + hash.finalize().map { String(format: "%02x", $0) }.joined()
    }

    private static func protect(_ root: URL) {
        try? FileManager.default.setAttributes([.protectionKey: FileProtectionType.complete, .posixPermissions: 0o700], ofItemAtPath: root.path)
        DaemonLocation.protectContents(of: root)
        DaemonLocation.excludeFromBackup(root)
    }

    private func ensureDirectory(_ url: URL) throws {
        try files.createDirectory(at: url, withIntermediateDirectories: true, attributes: [.protectionKey: FileProtectionType.complete, .posixPermissions: 0o700])
    }

    private func removeIfPresent(_ url: URL) throws {
        do { try files.removeItem(at: url) } catch CocoaError.fileNoSuchFile {}
    }
}
