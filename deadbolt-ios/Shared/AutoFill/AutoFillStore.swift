import CryptoKit
import Foundation
import LocalAuthentication

struct AutoFillVaultManifestEntry: Codable, Identifiable, Equatable, Sendable {
    var id: String
    var name: String
    var generationId: String
    var revision: UInt64
    var itemCount: Int
    var issuedUnix: UInt64
    var expiresUnix: UInt64
    var member: Bool

    func isExpired(at nowUnix: UInt64 = UInt64(Date().timeIntervalSince1970)) -> Bool {
        nowUnix >= expiresUnix
    }
}

struct AutoFillManifest: Codable, Equatable, Sendable {
    var version: Int
    var installId: String
    var vaults: [AutoFillVaultManifestEntry]
}

struct AutoFillLoginInput: Sendable {
    let itemId: String
    let title: String
    let username: String
    let origins: [AutoFillOrigin]
    let password: WipeableData?
    let totpSecret: WipeableData?

    var hasPassword: Bool { password.map { !$0.isEmpty } ?? false }
    var hasTotp: Bool { totpSecret.map { !$0.isEmpty } ?? false }
}

final class AutoFillLoginRecord: Identifiable, @unchecked Sendable {
    let itemId: String
    let title: String
    let username: String
    let origins: [AutoFillOrigin]
    let hasPassword: Bool
    let hasTotp: Bool
    private let passwordBuffer: WipeableData?
    private let totpBuffer: WipeableData?

    var id: String { itemId }

    init(
        itemId: String,
        title: String,
        username: String,
        origins: [AutoFillOrigin],
        password: WipeableData?,
        totpSecret: WipeableData?
    ) {
        self.itemId = itemId
        self.title = title
        self.username = username
        self.origins = origins
        self.passwordBuffer = password
        self.totpBuffer = totpSecret
        self.hasPassword = password.map { !$0.isEmpty } ?? false
        self.hasTotp = totpSecret.map { !$0.isEmpty } ?? false
    }

    func passwordString() -> String? {
        passwordBuffer?.utf8String()
    }

    func totpCode(at nowUnix: UInt64 = UInt64(Date().timeIntervalSince1970)) throws -> String? {
        guard let totpBuffer, !totpBuffer.isEmpty else { return nil }
        return try AutoFillTOTP.code(for: totpBuffer, at: nowUnix)
    }

    func wipe() {
        passwordBuffer?.wipe()
        totpBuffer?.wipe()
    }

    deinit {
        wipe()
    }
}

final class OpenAutoFillVault: @unchecked Sendable {
    let manifest: AutoFillVaultManifestEntry
    let entries: [AutoFillLoginRecord]

    init(manifest: AutoFillVaultManifestEntry, entries: [AutoFillLoginRecord]) {
        self.manifest = manifest
        self.entries = entries
    }

    func wipe() {
        for entry in entries {
            entry.wipe()
        }
    }

    deinit {
        wipe()
    }
}

private struct EncodedLoginEntry: Codable {
    let itemId: String
    let title: String
    let username: String
    let origins: [AutoFillOrigin]
    let password: Data?
    let totpSecret: Data?
}

private struct EncodedVaultPayload: Codable {
    let version: Int
    let vaultId: String
    let vaultName: String
    let generationId: String
    let revision: UInt64
    let issuedUnix: UInt64
    let expiresUnix: UInt64
    let entries: [EncodedLoginEntry]
}

enum AutoFillStore {
    static let appGroup = "group.dev.zackbart.deadbolt"
    static let formatVersion = 1
    static let leaseSeconds: UInt64 = 7 * 24 * 60 * 60

    enum Failure: LocalizedError, Equatable {
        case containerUnavailable
        case noBiometrics(String?)
        case keysMissing
        case expired
        case revoked
        case corrupt(String)

        var errorDescription: String? {
            switch self {
            case .containerUnavailable:
                return "Deadbolt’s shared AutoFill container is unavailable."
            case let .noBiometrics(detail):
                return "AutoFill requires Face ID or Touch ID." + (detail.map { " (\($0))" } ?? "")
            case .keysMissing:
                return "AutoFill keys aren’t ready yet. Open and unlock Deadbolt once."
            case .expired:
                return "Deadbolt’s 7-day AutoFill lease expired. Open and unlock Deadbolt to refresh it."
            case .revoked:
                return "This vault is no longer available for AutoFill."
            case let .corrupt(detail):
                return "AutoFill data couldn’t be verified (\(detail)). Open Deadbolt to refresh it."
            }
        }
    }

    static func defaultRoot() throws -> URL {
        guard let group = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: appGroup) else {
            throw Failure.containerUnavailable
        }
        return group.appendingPathComponent("AutoFill", isDirectory: true)
    }

    static func vaultsDir(in root: URL) -> URL {
        root.appendingPathComponent("vaults", isDirectory: true)
    }

    static func manifestURL(in root: URL) -> URL {
        root.appendingPathComponent("manifest.json")
    }

    static func generationFileURL(vaultID: String, generationID: String, in root: URL) -> URL {
        vaultsDir(in: root)
            .appendingPathComponent(vaultID, isDirectory: true)
            .appendingPathComponent("gen-\(generationID).enc")
    }

    static func aad(vaultID: String, generationID: String, expiresUnix: UInt64) -> Data {
        Data("deadbolt-autofill-v\(formatVersion)|\(vaultID)|\(generationID)|\(expiresUnix)".utf8)
    }

    static func readManifest(in root: URL? = nil) -> AutoFillManifest? {
        guard let base = try? (root ?? defaultRoot()),
              let data = try? Data(contentsOf: manifestURL(in: base)),
              let manifest = try? JSONDecoder().decode(AutoFillManifest.self, from: data),
              manifest.version == formatVersion else {
            return nil
        }
        return manifest
    }

    static func activeVaults(in root: URL? = nil) -> [AutoFillVaultManifestEntry] {
        guard let manifest = readManifest(in: root) else { return [] }
        return manifest.vaults
            .filter(\.member)
            .sorted { $0.name.localizedStandardCompare($1.name) == .orderedAscending }
    }

    static func serializePlaintext(
        vaultID: String,
        vaultName: String,
        generationID: String,
        revision: UInt64,
        issuedUnix: UInt64,
        expiresUnix: UInt64,
        entries: [AutoFillLoginInput]
    ) throws -> Data {
        let filtered = entries
            .filter { $0.hasPassword || $0.hasTotp }
            .sorted {
                let lhs = ($0.title.lowercased(), $0.itemId)
                let rhs = ($1.title.lowercased(), $1.itemId)
                return lhs < rhs
            }
            .map { entry in
                EncodedLoginEntry(
                    itemId: entry.itemId,
                    title: entry.title,
                    username: entry.username,
                    origins: entry.origins,
                    password: entry.password?.copyBytes(),
                    totpSecret: entry.totpSecret?.copyBytes()
                )
            }
        let payload = EncodedVaultPayload(
            version: formatVersion,
            vaultId: vaultID,
            vaultName: vaultName,
            generationId: generationID,
            revision: revision,
            issuedUnix: issuedUnix,
            expiresUnix: expiresUnix,
            entries: filtered
        )
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys]
        return try encoder.encode(payload)
    }

    static func commitVault(
        vaultID: String,
        vaultName: String,
        revision: UInt64,
        entries: [AutoFillLoginInput],
        installID: String,
        nowUnix: UInt64 = UInt64(Date().timeIntervalSince1970),
        root: URL? = nil,
        keyWriter: ((Data, String, String) throws -> Void)? = nil,
        oldKeyCleaner: ((String, String) throws -> Void)? = nil
    ) throws -> AutoFillVaultManifestEntry {
        let base = try root ?? defaultRoot()
        let vaults = vaultsDir(in: base)
        let vaultDir = vaults.appendingPathComponent(vaultID, isDirectory: true)
        try ensureProtectedDirectory(base)
        try ensureProtectedDirectory(vaults)
        try ensureProtectedDirectory(vaultDir)

        let generationID = UUID().uuidString.replacingOccurrences(of: "-", with: "").lowercased()
        let expiresUnix = nowUnix.saturatingAdd(leaseSeconds)
        var plaintext = try serializePlaintext(
            vaultID: vaultID,
            vaultName: vaultName,
            generationID: generationID,
            revision: revision,
            issuedUnix: nowUnix,
            expiresUnix: expiresUnix,
            entries: entries
        )
        defer { WipeableData.zeroize(&plaintext) }

        let symmetricKey = SymmetricKey(size: .bits256)
        var rawKey = symmetricKey.withUnsafeBytes { Data($0) }
        defer { WipeableData.zeroize(&rawKey) }

        let sealed = try AES.GCM.seal(
            plaintext,
            using: symmetricKey,
            authenticating: aad(vaultID: vaultID, generationID: generationID, expiresUnix: expiresUnix)
        )
        guard let combined = sealed.combined else {
            throw Failure.corrupt("encryption failed")
        }

        let stagedURL = generationFileURL(vaultID: vaultID, generationID: generationID, in: base)
        try writeProtectedFile(combined, to: stagedURL)

        do {
            if let keyWriter {
                try keyWriter(rawKey, vaultID, generationID)
            } else {
                try AutoFillKeychain.setKey(rawKey, vaultID: vaultID, generationID: generationID)
            }
        } catch {
            try? FileManager.default.removeItem(at: stagedURL)
            throw error
        }

        let entry = AutoFillVaultManifestEntry(
            id: vaultID,
            name: vaultName,
            generationId: generationID,
            revision: revision,
            itemCount: entries.filter { $0.hasPassword || $0.hasTotp }.count,
            issuedUnix: nowUnix,
            expiresUnix: expiresUnix,
            member: true
        )
        var existingVaults = readManifest(in: base)?.vaults.filter { $0.id != vaultID } ?? []
        existingVaults.append(entry)
        let manifest = AutoFillManifest(version: formatVersion, installId: installID, vaults: existingVaults)
        try writeManifest(manifest, in: base)

        let currentName = stagedURL.lastPathComponent
        if let files = try? FileManager.default.contentsOfDirectory(atPath: vaultDir.path) {
            for name in files where name.hasPrefix("gen-") && name.hasSuffix(".enc") && name != currentName {
                try? FileManager.default.removeItem(at: vaultDir.appendingPathComponent(name))
            }
        }
        if let oldKeyCleaner {
            try? oldKeyCleaner(vaultID, generationID)
        } else {
            try? AutoFillKeychain.deleteOldKeys(vaultID: vaultID, keepingGeneration: generationID)
        }
        return entry
    }

    static func openVault(
        entry: AutoFillVaultManifestEntry,
        keyBuffer: WipeableData,
        nowUnix: UInt64 = UInt64(Date().timeIntervalSince1970),
        root: URL? = nil
    ) throws -> OpenAutoFillVault {
        guard entry.member else { throw Failure.revoked }
        guard !entry.isExpired(at: nowUnix) else { throw Failure.expired }
        let base = try root ?? defaultRoot()
        let fileURL = generationFileURL(vaultID: entry.id, generationID: entry.generationId, in: base)
        let combined: Data
        do {
            combined = try Data(contentsOf: fileURL)
        } catch {
            throw Failure.corrupt("missing store file")
        }
        let box = try AES.GCM.SealedBox(combined: combined)
        var plaintext: Data = try keyBuffer.withUnsafeBytes { keyRaw in
            let key = SymmetricKey(data: keyRaw)
            return try AES.GCM.open(
                box,
                using: key,
                authenticating: aad(vaultID: entry.id, generationID: entry.generationId, expiresUnix: entry.expiresUnix)
            )
        }
        defer { WipeableData.zeroize(&plaintext) }

        let decoded = try JSONDecoder().decode(EncodedVaultPayload.self, from: plaintext)
        guard decoded.version == formatVersion,
              decoded.vaultId == entry.id,
              decoded.generationId == entry.generationId,
              decoded.expiresUnix == entry.expiresUnix else {
            throw Failure.corrupt("payload mismatch")
        }
        guard nowUnix < decoded.expiresUnix else {
            throw Failure.expired
        }
        let records = decoded.entries.map { item in
            AutoFillLoginRecord(
                itemId: item.itemId,
                title: item.title,
                username: item.username,
                origins: item.origins,
                password: item.password.map(WipeableData.init),
                totpSecret: item.totpSecret.map(WipeableData.init)
            )
        }
        return OpenAutoFillVault(manifest: entry, entries: records)
    }

    static func verifyActiveMembership(
        vaultID: String,
        generationID: String,
        nowUnix: UInt64 = UInt64(Date().timeIntervalSince1970),
        root: URL? = nil
    ) throws {
        guard let manifest = readManifest(in: root),
              let entry = manifest.vaults.first(where: { $0.id == vaultID }),
              entry.member,
              entry.generationId == generationID else {
            throw Failure.revoked
        }
        guard !entry.isExpired(at: nowUnix) else {
            throw Failure.expired
        }
    }

    static func revokeVault(
        _ vaultID: String,
        installID: String,
        root: URL? = nil,
        deleteKeychain: Bool = true
    ) throws {
        let base = try root ?? defaultRoot()
        if let manifest = readManifest(in: base) {
            let remaining = manifest.vaults.filter { $0.id != vaultID }
            try writeManifest(AutoFillManifest(version: formatVersion, installId: installID, vaults: remaining), in: base)
        }
        if deleteKeychain {
            try AutoFillKeychain.deleteOldKeys(vaultID: vaultID, keepingGeneration: nil)
        }
        let dir = vaultsDir(in: base).appendingPathComponent(vaultID, isDirectory: true)
        if FileManager.default.fileExists(atPath: dir.path) {
            try FileManager.default.removeItem(at: dir)
        }
    }

    @discardableResult
    static func pruneVaults(
        keeping activeIDs: Set<String>,
        installID: String,
        root: URL? = nil,
        deleteKeychain: Bool = true
    ) throws -> Bool {
        let base = try root ?? defaultRoot()
        let existingManifest = readManifest(in: base)
        let manifestIDs = Set(existingManifest?.vaults.map(\.id) ?? [])
        let diskIDs = Set((try? FileManager.default.contentsOfDirectory(atPath: vaultsDir(in: base).path)) ?? [])
        let stale = manifestIDs.union(diskIDs).subtracting(activeIDs)
        guard !stale.isEmpty else { return false }
        if let existingManifest {
            let kept = existingManifest.vaults.filter { activeIDs.contains($0.id) }
            try writeManifest(AutoFillManifest(version: formatVersion, installId: installID, vaults: kept), in: base)
        }
        for vaultID in stale {
            if deleteKeychain {
                try AutoFillKeychain.deleteOldKeys(vaultID: vaultID, keepingGeneration: nil)
            }
            let dir = vaultsDir(in: base).appendingPathComponent(vaultID, isDirectory: true)
            if FileManager.default.fileExists(atPath: dir.path) {
                try FileManager.default.removeItem(at: dir)
            }
        }
        return true
    }

    static func wipeAll(root: URL? = nil, deleteKeychain: Bool = true) throws {
        if deleteKeychain {
            try AutoFillKeychain.deleteAllKeys()
        }
        guard let base = try? (root ?? defaultRoot()) else { return }
        if FileManager.default.fileExists(atPath: base.path) {
            try FileManager.default.removeItem(at: base)
        }
    }

    static func unlock(
        reason: String,
        onlyVaultID: String? = nil,
        root: URL? = nil
    ) async throws -> (open: [OpenAutoFillVault], failed: [(AutoFillVaultManifestEntry, Error)]) {
        let base = try root ?? defaultRoot()
        let targets = activeVaults(in: base).filter { onlyVaultID == nil || $0.id == onlyVaultID }
        guard !targets.isEmpty else { return ([], []) }

        let context = LAContext()
        context.localizedFallbackTitle = ""
        var policyError: NSError?
        guard context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: &policyError) else {
            throw Failure.noBiometrics(policyError?.localizedDescription)
        }
        try await context.evaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, localizedReason: reason)
        defer { context.invalidate() }

        let nowUnix = UInt64(Date().timeIntervalSince1970)
        var open: [OpenAutoFillVault] = []
        var failed: [(AutoFillVaultManifestEntry, Error)] = []
        for entry in targets {
            do {
                guard let keyBuffer = try AutoFillKeychain.key(
                    vaultID: entry.id,
                    generationID: entry.generationId,
                    context: context
                ) else {
                    throw Failure.keysMissing
                }
                defer { keyBuffer.wipe() }
                let vault = try openVault(entry: entry, keyBuffer: keyBuffer, nowUnix: nowUnix, root: base)
                open.append(vault)
            } catch {
                failed.append((entry, error))
            }
        }
        return (open, failed)
    }

    private static func writeManifest(_ manifest: AutoFillManifest, in root: URL) throws {
        try ensureProtectedDirectory(root)
        let data = try JSONEncoder().encode(manifest)
        try writeProtectedFile(data, to: manifestURL(in: root))
    }

    private static func ensureProtectedDirectory(_ url: URL) throws {
        try FileManager.default.createDirectory(
            at: url,
            withIntermediateDirectories: true,
            attributes: [.protectionKey: FileProtectionType.complete, .posixPermissions: 0o700]
        )
        try FileManager.default.setAttributes(
            [.protectionKey: FileProtectionType.complete, .posixPermissions: 0o700],
            ofItemAtPath: url.path
        )
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        var mutable = url
        try mutable.setResourceValues(values)
    }

    private static func writeProtectedFile(_ data: Data, to url: URL) throws {
        try data.write(to: url, options: [.atomic, .completeFileProtection])
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        var mutable = url
        try mutable.setResourceValues(values)
    }
}

private extension UInt64 {
    func saturatingAdd(_ rhs: UInt64) -> UInt64 {
        let (sum, overflow) = addingReportingOverflow(rhs)
        return overflow ? .max : sum
    }
}
