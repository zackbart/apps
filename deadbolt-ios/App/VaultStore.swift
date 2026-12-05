import Foundation
import SwiftUI
import UIKit

@MainActor
final class VaultStore: ObservableObject {
    enum Phase: Equatable { case starting, failed(String), setup, locked, unlocked }

    @Published private(set) var phase: Phase = .starting
    @Published private(set) var device: DeviceInfo?
    @Published private(set) var vaults: [VaultInfo] = []
    @Published private(set) var items: [Item] = []
    @Published private(set) var loadingItems = false
    @Published private(set) var syncing = false
    @Published private(set) var lastSync: String?
    @Published private(set) var upgradePending = false
    @Published var vaultFilter: String?
    @Published var pendingKits: [CreatedVault] = []
    @Published var notice: String?

    private var daemon: Daemon?
    private var watchTask: Task<Void, Never>?
    private var refreshTask: Task<Void, Never>?

    init() {
        Task.detached(priority: .userInitiated) {
            do {
                let daemon = try Daemon(process: "app")
                await MainActor.run { self.daemon = daemon }
                await self.refreshStatus()
            } catch {
                await MainActor.run { self.phase = .failed(error.localizedDescription) }
            }
        }
    }

    var visibleVaults: [VaultInfo] {
        guard let vaultFilter else { return vaults }
        return vaults.filter { $0.id == vaultFilter }
    }

    func vaultLabel(_ id: String) -> String {
        guard let vault = vaults.first(where: { $0.id == id }) else { return String(id.prefix(8)) }
        let shared = vaults.contains { $0.id != id && $0.name == vault.name }
        return shared ? "\(vault.name) · \(vault.id.prefix(8))" : vault.name
    }

    var showsVaultLabels: Bool { visibleVaults.count > 1 }
    var defaultVault: VaultInfo? { vaults.first { $0.default } ?? vaults.first }

    private func engine() throws -> Daemon {
        guard let daemon else { throw DaemonError.failed("Deadbolt is still starting.") }
        return daemon
    }

    func refreshStatus() async {
        do {
            let status = try await engine().call("status", as: DaemonStatus.self)
            device = status.device
            upgradePending = status.v1Store
            vaults = status.vaults.sorted { ($0.default ? 0 : 1, $0.name) < ($1.default ? 0 : 1, $1.name) }
            if let vaultFilter, !vaults.contains(where: { $0.id == vaultFilter }) { self.vaultFilter = nil }
            let next: Phase = !status.initialized ? .setup : status.unlocked ? .unlocked : .locked
            let unlocking = next == .unlocked && phase != .unlocked
            phase = next
            if unlocking { startWatching() }
            if next == .unlocked { await reloadItems() } else { stopWatching(); items = [] }
        } catch {
            if phase == .starting { phase = .failed(error.localizedDescription) } else { notice = error.localizedDescription }
        }
    }

    func reloadItems() async {
        guard phase == .unlocked, let daemon else { return }
        loadingItems = true
        defer { loadingItems = false }
        var loaded: [Item] = []
        for vault in vaults where vault.member {
            struct Listing: Decodable { let items: [Item] }
            guard let listing = try? await daemon.call("item-list", ["vault": vault.id, "query": [String]()], as: Listing.self) else { continue }
            loaded += listing.items.map { var item = $0; item.vault = vault.id; return item }
        }
        items = loaded.sorted { ($0.favorite ? 0 : 1, $0.label.lowercased()) < ($1.favorite ? 0 : 1, $1.label.lowercased()) }
    }

    private func scheduleRefresh() {
        refreshTask?.cancel()
        refreshTask = Task {
            try? await Task.sleep(for: .milliseconds(150))
            guard !Task.isCancelled else { return }
            await refreshStatus()
        }
    }

    private func startWatching() {
        stopWatching()
        guard let daemon else { return }
        watchTask = Task.detached(priority: .utility) { [weak self] in
            while !Task.isCancelled {
                try? await daemon.watch { change in
                    guard change != "watching" else { return }
                    Task { @MainActor in self?.scheduleRefresh() }
                }
                try? await Task.sleep(for: .seconds(1))
            }
        }
    }

    private func stopWatching() {
        watchTask?.cancel()
        watchTask = nil
    }

    func setUp(passphrase: String, deviceName: String, vaultName: String) async throws {
        let daemon = try engine()
        try await daemon.call("setup", ["passphrase": passphrase, "device_name": deviceName])
        let created = try await createVaultRequest(daemon, name: vaultName)
        pendingKits.append(created)
        await refreshStatus()
    }

    func unlock(passphrase: String) async throws {
        let reply = try await engine().call("unlock", ["passphrase": passphrase, "timeout_secs": 900])
        if let migrated = reply["migrated"] as? [[String: Any]] {
            pendingKits += migrated.compactMap { Self.kit($0, upgraded: true) }
            QuickUnlock.removeV1Key()
        }
        await refreshStatus()
    }

    func unlockWithBiometrics() async throws {
        let passphrase = try await Task.detached { try QuickUnlock.read(reason: "Unlock your Deadbolt vaults") }.value
        do { try await unlock(passphrase: passphrase) }
        catch let error as DaemonError where error.code == "wrong-passphrase" {
            QuickUnlock.disable()
            throw DaemonError(code: error.code, message: "Your passphrase changed. Unlock with it once to turn \(QuickUnlock.biometryName) back on.")
        }
    }

    func enableQuickUnlock(passphrase: String) async throws {
        try await engine().call("unlock", ["passphrase": passphrase, "timeout_secs": 900])
        try QuickUnlock.enable(passphrase: passphrase)
    }

    func lock() {
        stopWatching()
        items = []
        if phase == .unlocked { phase = .locked }
        guard let daemon else { return }
        Task.detached { _ = try? await daemon.call("lock") }
    }

    func join(deviceName: String?, passphrase: String?, onCode: @escaping @MainActor (String) -> Void) async throws -> VaultInfo {
        struct Joined: Decodable { let vault: VaultInfo }
        var arguments: [String: Any] = [:]
        if let deviceName { arguments["device_name"] = deviceName }
        if let passphrase { arguments["passphrase"] = passphrase }
        let joined = try await engine().conversation("join", arguments, as: Joined.self, events: { event in
            if event["event"] as? String == "code", let code = event["code"] as? String {
                Task { @MainActor in onCode(code) }
            }
        }, answer: { _ in
            passphrase.map { ["answer": true, "passphrase": $0] } ?? ["answer": true]
        })
        await refreshStatus()
        return joined.vault
    }

    func createVault(name: String) async throws -> CreatedVault {
        let created = try await createVaultRequest(try engine(), name: name)
        await refreshStatus()
        return created
    }

    private func createVaultRequest(_ daemon: Daemon, name: String) async throws -> CreatedVault {
        let reply = try await daemon.call("vault-create", ["name": name])
        guard let created = Self.kit(reply) else { throw DaemonError.failed("Deadbolt created the vault but didn’t return its recovery kit.") }
        return created
    }

    private static func kit(_ object: [String: Any], upgraded: Bool = false) -> CreatedVault? {
        guard let vaultObject = object["vault"], let kit = object["recovery_kit"] as? String,
              let data = try? JSONSerialization.data(withJSONObject: vaultObject),
              let vault = try? JSONDecoder().decode(VaultInfo.self, from: data) else { return nil }
        return CreatedVault(vault: vault, recoveryKit: kit, upgraded: upgraded)
    }

    func renameVault(_ vault: VaultInfo, to name: String) async throws {
        try await engine().call("vault-rename", ["vault": vault.id, "name": name])
        await refreshStatus()
    }

    func makeDefault(_ vault: VaultInfo) async throws {
        try await engine().call("vault-default", ["vault": vault.id])
        await refreshStatus()
    }

    func devices(in vault: VaultInfo) async throws -> [DeviceInfo] {
        struct Devices: Decodable { let devices: [DeviceInfo] }
        return try await engine().call("devices", ["vault": vault.id], as: Devices.self).devices
    }

    func removeDevice(_ device: DeviceInfo, from vault: VaultInfo) async throws {
        try await engine().call("device-remove", ["vault": vault.id, "device": device.id])
        await refreshStatus()
    }

    func approve(code: String, into vault: VaultInfo) async throws -> DeviceInfo {
        struct Approved: Decodable { let device: DeviceInfo }
        let approved = try await engine().call("pair", ["code": code, "vault": vault.id], as: Approved.self)
        await refreshStatus()
        return approved.device
    }

    func sync() async {
        guard !syncing, phase == .unlocked else { return }
        syncing = true
        defer { syncing = false }
        struct Synced: Decodable {
            struct Peer: Decodable { let device: DeviceInfo; let sent: Int; let received: Int; let error: String? }
            let peers: [Peer]
        }
        do {
            let result = try await engine().call("sync", [:], as: Synced.self)
            if result.peers.isEmpty { lastSync = "No other devices to sync with yet." }
            else {
                let reached = result.peers.filter { $0.error == nil }
                lastSync = reached.isEmpty ? "No devices were reachable." : "Synced with \(reached.map(\.device.displayName).joined(separator: ", "))."
            }
            await refreshStatus()
        } catch {
            lastSync = error.localizedDescription
        }
    }

    func item(_ item: Item) async throws -> Item {
        struct Got: Decodable { let item: Item }
        var got = try await engine().call("item-get", ["vault": item.vault, "query": [item.id], "otp": true], as: Got.self).item
        got.vault = item.vault
        return got
    }

    func code(for item: Item) async throws -> OneTimeCode {
        struct Coded: Decodable { let code: OneTimeCode }
        return try await engine().call("item-code", ["vault": item.vault, "query": [item.id]], as: Coded.self).code
    }

    func create(kind: String, name: String, fields: [(String, String)], vault: String) async throws {
        var arguments: [String: Any] = ["vault": vault, "kind": kind, "fields": fields.map { ["name": $0.0, "value": $0.1] }]
        if !name.isEmpty { arguments["name"] = name }
        try await engine().call("item-new", arguments)
        await reloadItems()
    }

    func update(_ item: Item, name: String?, fields: [(String, String)], unset: [String]) async throws {
        var arguments: [String: Any] = ["vault": item.vault, "query": [item.id], "fields": fields.map { ["name": $0.0, "value": $0.1] }, "unset": unset]
        if let name { arguments["name"] = name }
        try await engine().call("item-set", arguments)
        await reloadItems()
    }

    func setFavorite(_ item: Item, _ favorite: Bool) async throws {
        try await engine().call("item-set", ["vault": item.vault, "query": [item.id], "fields": [[String: String]](), "unset": [String](), "favorite": favorite])
        await reloadItems()
    }

    func delete(_ item: Item) async throws {
        try await engine().call("item-remove", ["vault": item.vault, "query": [item.id]])
        await reloadItems()
    }

    func generatePassword(length: Int = 24, symbols: Bool = true) async throws -> String {
        let reply = try await engine().call("generate", ["length": length, "symbols": symbols])
        guard let password = reply["password"] as? String else { throw DaemonError.failed("Deadbolt couldn’t generate a password.") }
        return password
    }

    func previewImport(_ text: String, vault: String) async throws -> ImportPreview {
        let reply = try await engine().call("import", ["vault": vault, "export": text, "apply": false])
        return ImportPreview(reply["report"] as? [String: Any] ?? [:])
    }

    func applyImport(_ text: String, vault: String) async throws -> ImportPreview {
        let reply = try await engine().call("import", ["vault": vault, "export": text, "apply": true])
        await reloadItems()
        return ImportPreview(reply["report"] as? [String: Any] ?? [:])
    }

    static func copy(_ value: String) {
        UIPasteboard.general.setItems([[UIPasteboard.typeAutomatic: value]], options: [.expirationDate: Date().addingTimeInterval(45), .localOnly: true])
    }
}
