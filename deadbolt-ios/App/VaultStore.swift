import Foundation
import LocalAuthentication
import SwiftUI
import UIKit

@MainActor
final class VaultStore: ObservableObject {
    enum Phase: Equatable { case starting, failed(String), setup, locked, unlocked }
    enum LockReason { case manual, background }

    struct JoinAttempt: Identifiable, Equatable {
        enum State: Equatable { case starting, waiting(code: String, expires: Date), joined(VaultInfo), failed(String), interrupted }
        let id = UUID()
        let vaultHint: String?
        var state: State = .starting

        var isLive: Bool {
            switch state {
            case .starting, .waiting: true
            default: false
            }
        }
    }

    static let idleTimeout = 300
    static let pairingGrace: TimeInterval = 20
    static let codeLifetime: TimeInterval = 300

    @Published private(set) var phase: Phase = .starting
    @Published private(set) var device: DeviceInfo?
    @Published private(set) var vaults: [VaultInfo] = []
    @Published private(set) var items: [Item] = []
    @Published private(set) var vaultProblems: [String: String] = [:]
    @Published private(set) var revisions: [String: Int] = [:]
    @Published private(set) var loadingItems = false
    @Published private(set) var syncing = false
    @Published private(set) var lastSync: String?
    @Published private(set) var upgradePending = false
    @Published private(set) var pendingKits: [CreatedVault] = []
    @Published private(set) var join: JoinAttempt?
    @Published private(set) var batch: BatchJoin?
    @Published private(set) var autoPromptBiometrics = true
    @Published var inlineKit: String?
    @Published var vaultFilter: String?
    @Published var notice: String?

    private var daemon: Daemon?
    private var generation = 0
    private var snapshotTicket = 0
    private var vaultTickets: [String: Int] = [:]
    private var itemsByVault: [String: [Item]] = [:]
    private var locksInFlight = 0
    private var watchTask: Task<Void, Never>?
    private var refreshTask: Task<Void, Never>?
    private var pendingSnapshot = false
    private var pendingVaults: Set<String> = []
    private var joinTask: Task<Void, Never>?
    private var batchTask: Task<Void, Never>?
    private var pairings = 0 { didSet { updateIdleTimer() } }
    private var biometricContext: LAContext?
    private var backgroundTask: UIBackgroundTaskIdentifier = .invalid
    private var backgroundLock: Task<Void, Never>?
    private var inBackground = false
    private var sharedKeychainPurged = false
    private var sharedCopyRetired = false
    private let autofill = AutoFillCoordinator()
    private var autoFillRevision: UInt64 = 0

    var autoFillError: String? { autofill.lastError }

    func refreshAutoFillNow() {
        guard phase == .unlocked, let daemon else { return }
        autoFillRevision &+= 1
        autofill.refreshNow(daemon: daemon, vaults: vaults, revision: autoFillRevision)
    }

    func clearAutoFillIfDisabled() async {
        await autofill.handleDisabledCleanup()
    }

    private func scheduleAutoFillRefresh() {
        guard phase == .unlocked, let daemon else { return }
        autoFillRevision &+= 1
        autofill.scheduleRefresh(daemon: daemon, vaults: vaults, revision: autoFillRevision)
    }

    init() {
        Task { await start() }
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
    var pairingActive: Bool { join?.isLive == true || batchTask != nil || pairings > 0 }
    var presentedKit: CreatedVault? { phase == .unlocked ? pendingKits.first { $0.id != inlineKit } : nil }

    private func engine() throws -> Daemon {
        guard let daemon else { throw DaemonError.failed("Deadbolt is still starting.") }
        return daemon
    }

    private func start() async {
        purgeSharedKeychain()
        if !UIApplication.shared.isProtectedDataAvailable {
            for await _ in NotificationCenter.default.notifications(named: UIApplication.protectedDataDidBecomeAvailableNotification) { break }
        }
        do {
            let daemon = try await Task.detached(priority: .userInitiated) { try Daemon(process: "app") }.value
            _ = try await daemon.ready()
            self.daemon = daemon
            if let problem = daemon.moveProblem { notice = "Deadbolt couldn’t move its data out of the shared container and will try again next launch: \(problem)" }
            await refreshSnapshot()
        } catch {
            phase = .failed(error.localizedDescription)
        }
    }

    func refreshSnapshot() async {
        guard let daemon else { return }
        snapshotTicket += 1
        let ticket = snapshotTicket
        let session = generation
        let startedVaults = vaultTickets
        let status: DaemonStatus
        do { status = try await daemon.call("status", as: DaemonStatus.self) } catch {
            if ticket == snapshotTicket { report(error) }
            return
        }
        guard ticket == snapshotTicket, session == generation else { return }
        let wasUnlocked = phase == .unlocked
        apply(status)
        guard phase == .unlocked else { return }
        await autofill.revokeRemovedVaults(activeVaults: vaults)
        guard ticket == snapshotTicket, session == generation, phase == .unlocked else { return }
        let members = vaults.filter(\.member).map(\.id)
        loadingItems = true
        let loads = await Self.fetch(members, from: daemon)
        guard ticket == snapshotTicket else { return }
        loadingItems = false
        guard session == generation, phase == .unlocked else { return }
        var next: [String: [Item]] = [:]
        for id in members {
            next[id] = itemsByVault[id]
            if vaultTickets[id] == startedVaults[id], let load = loads[id] { record(load, vault: id, into: &next) }
        }
        vaultProblems = vaultProblems.filter { members.contains($0.key) }
        publish(next)
        if !wasUnlocked { refreshAutoFillNow() } else { scheduleAutoFillRefresh() }
    }

    func reloadVault(_ id: String) async {
        guard phase == .unlocked, let daemon, vaults.contains(where: { $0.id == id && $0.member }) else { return }
        let ticket = (vaultTickets[id] ?? 0) + 1
        vaultTickets[id] = ticket
        let session = generation
        let load = await Self.fetch([id], from: daemon)[id]
        guard session == generation, vaultTickets[id] == ticket, phase == .unlocked, let load else { return }
        var next = itemsByVault
        record(load, vault: id, into: &next)
        publish(next)
        scheduleAutoFillRefresh()
    }

    private func record(_ load: Result<ItemListing, Error>, vault id: String, into next: inout [String: [Item]]) {
        switch load {
        case .success(let listing):
            next[id] = listing.items
            revisions[id, default: 0] += 1
            vaultProblems[id] = listing.unreadable == 0 ? nil : listing.unreadable == 1
                ? "1 item in this vault couldn’t be shown. Update Deadbolt to see it."
                : "\(listing.unreadable) items in this vault couldn’t be shown. Update Deadbolt to see them."
        case .failure(let error as DaemonError) where error.code == "cancelled":
            break
        case .failure(let error):
            vaultProblems[id] = error.localizedDescription
        }
    }

    private func publish(_ next: [String: [Item]]) {
        itemsByVault = next
        items = ItemListing.ordered(next.values.flatMap { $0 })
    }

    nonisolated private static func fetch(_ vaults: [String], from daemon: Daemon) async -> [String: Result<ItemListing, Error>] {
        var loads: [String: Result<ItemListing, Error>] = [:]
        for id in vaults {
            do {
                let listing = try await daemon.call("item-list", ["vault": id, "query": [String]()], as: ItemListing.self)
                loads[id] = .success(listing.tagged(vault: id))
            } catch {
                loads[id] = .failure(error)
            }
        }
        return loads
    }

    private func apply(_ status: DaemonStatus) {
        device = status.device
        upgradePending = status.v1Store
        vaults = status.vaults.sorted { ($0.default ? 0 : 1, $0.name, $0.id) < ($1.default ? 0 : 1, $1.name, $1.id) }
        if let vaultFilter, !vaults.contains(where: { $0.id == vaultFilter }) { self.vaultFilter = nil }
        let unlocked = status.unlocked && locksInFlight == 0
        let next: Phase = !status.initialized ? .setup : unlocked ? .unlocked : .locked
        if phase == .unlocked, next != .unlocked {
            endSession()
            autoPromptBiometrics = false
        }
        let opening = next == .unlocked && phase != .unlocked
        phase = next
        if opening {
            startWatching()
            retireSharedCopy()
        }
    }

    private func purgeSharedKeychain() {
        guard !sharedKeychainPurged else { return }
        sharedKeychainPurged = QuickUnlock.purgeSharedItems()
    }

    private func retireSharedCopy() {
        guard !sharedCopyRetired, let storage = daemon?.storage else { return }
        sharedCopyRetired = true
        Task {
            let outcome = await Task.detached(priority: .utility) { storage.retireSharedCopy() }.value
            switch outcome {
            case .nothing, .removed: break
            case .changedSinceMove: notice = "An older copy of your vaults is still in the shared container because it changed after Deadbolt moved it. Nothing was deleted."
            case .failed: sharedCopyRetired = false
            }
        }
    }

    private func endSession() {
        generation += 1
        stopWatching()
        refreshTask?.cancel()
        refreshTask = nil
        pendingSnapshot = false
        pendingVaults = []
        itemsByVault = [:]
        vaultTickets = [:]
        items = []
        vaultProblems = [:]
        loadingItems = false
        autofill.cancelAndClear()
        if phase == .unlocked { phase = .locked }
    }

    private func report(_ error: Error) {
        if let reason = Daemon.exitReason {
            endSession()
            phase = .failed("Deadbolt stopped: \(reason)")
        } else if phase == .starting {
            phase = .failed(error.localizedDescription)
        } else if (error as? DaemonError)?.code != "cancelled" {
            notice = error.localizedDescription
        }
    }

    private func startWatching() {
        stopWatching()
        guard let daemon else { return }
        let session = generation
        watchTask = Task { [weak self] in
            while !Task.isCancelled {
                do {
                    try await daemon.watch { change in
                        Task { @MainActor in self?.handle(change, session: session) }
                    }
                } catch {
                    if Daemon.exitReason != nil {
                        self?.report(error)
                        return
                    }
                }
                try? await Task.sleep(for: .seconds(1))
            }
        }
    }

    private func stopWatching() {
        watchTask?.cancel()
        watchTask = nil
    }

    private func handle(_ change: [String: Any], session: Int) {
        guard session == generation else { return }
        switch change["change"] as? String {
        case "items":
            if let vault = change["vault"] as? String { pendingVaults.insert(vault) } else { pendingSnapshot = true }
        case "watching", "resync", "vaults", "devices", "locked", "unlocked", "stopping":
            pendingSnapshot = true
        default:
            return
        }
        guard refreshTask == nil else { return }
        refreshTask = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(150))
            guard let self, !Task.isCancelled else { return }
            self.refreshTask = nil
            let snapshot = self.pendingSnapshot
            let changed = self.pendingVaults
            self.pendingSnapshot = false
            self.pendingVaults = []
            if snapshot { await self.refreshSnapshot() } else { for vault in changed { await self.reloadVault(vault) } }
        }
    }

    func setUp(passphrase: String, deviceName: String, vaultName: String) async throws {
        let daemon = try engine()
        try await daemon.call("setup", ["passphrase": passphrase, "device_name": deviceName])
        await applyIdleTimeout()
        do { pendingKits.append(try await createVaultRequest(daemon, name: vaultName)) }
        catch { notice = "Deadbolt is set up, but it couldn’t create \(vaultName): \(error.localizedDescription) Create it from Manage Vaults." }
        await refreshSnapshot()
    }

    private func applyIdleTimeout() async {
        _ = try? await daemon?.call("settings-set", ["unlock_timeout_secs": Self.idleTimeout])
    }

    func unlock(passphrase: String) async throws {
        let reply = try await engine().call("unlock", ["passphrase": passphrase, "timeout_secs": Self.idleTimeout])
        if let migrated = reply["migrated"] as? [[String: Any]] {
            let kits = migrated.compactMap { Self.kit($0, upgraded: true) }
            if kits.count < migrated.count {
                notice = "Deadbolt upgraded your vaults but couldn’t show every new recovery kit. Create a new recovery kit on a desktop for any vault without one."
            }
            pendingKits += kits.filter { kit in !pendingKits.contains { $0.id == kit.id } }
        }
        await refreshSnapshot()
    }

    func unlockWithBiometrics() async throws {
        biometricContext?.invalidate()
        let context = LAContext()
        biometricContext = context
        defer { if biometricContext === context { biometricContext = nil } }
        let passphrase = try await Task.detached { try QuickUnlock.read(reason: "Unlock your Deadbolt vaults", context: context) }.value
        do { try await unlock(passphrase: passphrase) }
        catch let error as DaemonError where error.code == "wrong-passphrase" {
            if !QuickUnlock.disable() { notice = "Deadbolt couldn’t clear the passphrase saved for \(QuickUnlock.biometryName). Turn it off in Settings." }
            throw DaemonError(code: "passphrase-changed", message: "Your passphrase changed. Unlock with it once to turn \(QuickUnlock.biometryName) back on.")
        }
    }

    func consumeAutoPrompt() -> Bool {
        guard autoPromptBiometrics else { return false }
        autoPromptBiometrics = false
        return true
    }

    func enableQuickUnlock(passphrase: String) async throws {
        let daemon = try engine()
        try await daemon.call("unlock", ["passphrase": passphrase, "timeout_secs": Self.idleTimeout + 1])
        _ = try? await daemon.call("unlock", ["passphrase": passphrase, "timeout_secs": Self.idleTimeout])
        try QuickUnlock.enable(passphrase: passphrase)
    }

    func lock(_ reason: LockReason = .manual) async {
        stopPairing(reason == .background ? "Pairing stopped because Deadbolt was in the background too long." : "Pairing stopped because Deadbolt locked.")
        endSession()
        autoPromptBiometrics = reason == .background
        biometricContext?.invalidate()
        biometricContext = nil
        guard let daemon else { return }
        locksInFlight += 1
        defer { locksInFlight -= 1 }
        _ = await Task { try? await daemon.call("lock") }.value
    }

    private func stopPairing(_ reason: String) {
        if join?.isLive == true, let id = join?.id {
            joinTask?.cancel()
            joinTask = nil
            updateJoin(id, .interrupted)
        }
        if let task = batchTask {
            task.cancel()
            batchTask = nil
            if let listening = batch?.remaining.first { setBatch(listening.id, .failed(reason)) }
            batch?.halted = reason
        }
        updateIdleTimer()
    }

    func sceneDidEnterBackground() {
        guard !inBackground else { return }
        inBackground = true
        biometricContext?.invalidate()
        backgroundTask = UIApplication.shared.beginBackgroundTask(withName: "Lock Deadbolt") { [weak self] in
            MainActor.assumeIsolated { self?.backgroundTimeExpired() }
        }
        backgroundLock = Task { [weak self] in
            guard let self else { return }
            let deadline = Date().addingTimeInterval(Self.pairingGrace)
            while self.pairingActive, Date() < deadline, !Task.isCancelled {
                try? await Task.sleep(for: .milliseconds(250))
            }
            guard !Task.isCancelled else { return }
            await self.lock(.background)
            self.endBackgroundTask()
        }
    }

    func sceneWillEnterForeground() {
        guard inBackground else { return }
        inBackground = false
        backgroundLock?.cancel()
        backgroundLock = nil
        endBackgroundTask()
        purgeSharedKeychain()
        if phase == .unlocked { Task { await sync() } }
    }

    func protectedDataWillBecomeUnavailable() {
        guard inBackground, backgroundLock != nil else { return }
        backgroundLock?.cancel()
        backgroundLock = Task { [weak self] in
            await self?.lock(.background)
            self?.endBackgroundTask()
        }
    }

    private func backgroundTimeExpired() {
        backgroundLock?.cancel()
        backgroundLock = nil
        if phase == .unlocked || pairingActive { Task { await lock(.background) } }
        endBackgroundTask()
    }

    private func endBackgroundTask() {
        guard backgroundTask != .invalid else { return }
        UIApplication.shared.endBackgroundTask(backgroundTask)
        backgroundTask = .invalid
    }

    private func updateIdleTimer() {
        UIApplication.shared.isIdleTimerDisabled = pairingActive
    }

    func startJoin(deviceName: String? = nil, passphrase: String? = nil, vaultHint: String? = nil) {
        guard joinTask == nil, join?.isLive != true else { return }
        let attempt = JoinAttempt(vaultHint: vaultHint)
        join = attempt
        updateIdleTimer()
        joinTask = Task { [weak self] in
            await self?.runJoin(attempt.id, deviceName: deviceName, passphrase: passphrase)
        }
    }

    func cancelJoin() {
        joinTask?.cancel()
        joinTask = nil
        join = nil
        updateIdleTimer()
    }

    func clearJoin() {
        guard join?.isLive != true else { return }
        join = nil
    }

    private func updateJoin(_ id: UUID, _ state: JoinAttempt.State) {
        guard join?.id == id else { return }
        join?.state = state
        updateIdleTimer()
    }

    private func joinRequest(deviceName: String? = nil, passphrase: String? = nil, code: String? = nil, listening: @escaping @MainActor (String) -> Void) async throws -> VaultInfo {
        struct Joined: Decodable { let vault: VaultInfo }
        var arguments: [String: Any] = [:]
        if let deviceName { arguments["device_name"] = deviceName }
        if let passphrase { arguments["passphrase"] = passphrase }
        if let code { arguments["code"] = code }
        return try await engine().conversation("join", arguments, as: Joined.self, events: { event in
            guard event["event"] as? String == "code", let code = event["code"] as? String else { return }
            Task { @MainActor in listening(code) }
        }, answer: { _ in
            passphrase.map { ["answer": true, "passphrase": $0] } ?? ["answer": false]
        }).vault
    }

    private func runJoin(_ id: UUID, deviceName: String?, passphrase: String?) async {
        defer { if join?.id == id { joinTask = nil } }
        do {
            let vault = try await joinRequest(deviceName: deviceName, passphrase: passphrase) { [weak self] code in
                self?.updateJoin(id, .waiting(code: code, expires: Date().addingTimeInterval(Self.codeLifetime)))
            }
            updateJoin(id, .joined(vault))
            if passphrase != nil {
                await applyIdleTimeout()
                if join?.id == id { join = nil }
            }
            await refreshSnapshot()
        } catch {
            guard join?.id == id, !Task.isCancelled else { return }
            if case .waiting(_, let expires) = join?.state, Date() >= expires {
                updateJoin(id, .failed("The pairing code expired before it was approved."))
            } else {
                updateJoin(id, .failed(error.localizedDescription))
            }
        }
    }

    func startBatch(_ vaults: [PastedVault], among listed: [PastedVault]) {
        guard batchTask == nil, !vaults.isEmpty else { return }
        let codes = vaults.compactMap { _ in Daemon.pairingCode() }
        guard codes.count == vaults.count else {
            notice = "Deadbolt couldn’t make pairing codes. Try again."
            return
        }
        batch = BatchJoin(vaults, codes: codes, among: listed + self.vaults.map { PastedVault(name: $0.name, idPrefix: String($0.id.prefix(8))) })
        runBatch()
    }

    func renewBatch() {
        guard batchTask == nil, renewCodes() else { return }
        batch?.halted = nil
        batch?.renewals = 0
        runBatch()
    }

    private func renewCodes() -> Bool {
        guard var next = batch else { return false }
        for index in next.entries.indices where !next.entries[index].joined {
            guard let code = Daemon.pairingCode() else { return false }
            next.entries[index].code = code
            next.entries[index].state = .queued
        }
        batch = next
        return true
    }

    func cancelBatch() {
        batchTask?.cancel()
        batchTask = nil
        batch = nil
        updateIdleTimer()
    }

    private func runBatch() {
        batchTask = Task { [weak self] in
            await self?.listenThroughBatch()
            guard !Task.isCancelled else { return }
            self?.batchTask = nil
            self?.updateIdleTimer()
        }
        updateIdleTimer()
    }

    private func listenThroughBatch() async {
        while let entry = batch?.remaining.first, batch?.halted == nil, !Task.isCancelled {
            do {
                let vault = try await joinRequest(code: entry.code) { [weak self] _ in
                    self?.setBatch(entry.id, .listening(expires: Date().addingTimeInterval(Self.codeLifetime)))
                }
                if let plan = batch, !plan.matches(vault, entry) {
                    setBatch(entry.id, .failed("Approved into \(vault.name) (\(vault.id.prefix(8))) instead"))
                    if let other = plan.entries.first(where: { $0.id != entry.id && plan.matches(vault, $0) }) { setBatch(other.id, .joined(vault)) }
                    batch?.halted = "The code for \(entry.vault.name) was approved into \(vault.name) (\(vault.id.prefix(8))), so Deadbolt stopped. If you didn’t expect that vault, remove this iPhone from it."
                } else {
                    setBatch(entry.id, .joined(vault))
                }
                await refreshSnapshot()
            } catch {
                if Task.isCancelled { return }
                var expired = false
                if case .listening(let expires)? = batch?.entries.first(where: { $0.id == entry.id })?.state { expired = Date() >= expires }
                if expired, (batch?.renewals ?? 0) < 3, renewCodes() {
                    batch?.renewals += 1
                    continue
                }
                let reason = expired ? "The code for \(entry.selector) expired before it was approved." : error.localizedDescription
                setBatch(entry.id, .failed(reason))
                batch?.halted = reason
            }
        }
    }

    private func setBatch(_ id: String, _ state: BatchJoin.Entry.State) {
        guard let index = batch?.entries.firstIndex(where: { $0.id == id }) else { return }
        batch?.entries[index].state = state
    }

    func createVault(name: String) async throws -> CreatedVault {
        let created = try await createVaultRequest(try engine(), name: name)
        inlineKit = created.id
        pendingKits.append(created)
        await refreshSnapshot()
        return created
    }

    func finishKit(_ id: String) {
        pendingKits.removeAll { $0.id == id }
        if inlineKit == id { inlineKit = nil }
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
        await refreshSnapshot()
    }

    func makeDefault(_ vault: VaultInfo) async throws {
        try await engine().call("vault-default", ["vault": vault.id])
        await refreshSnapshot()
    }

    func devices(in vault: VaultInfo) async throws -> [DeviceInfo] {
        struct Devices: Decodable { let devices: [DeviceInfo] }
        return try await engine().call("devices", ["vault": vault.id], as: Devices.self).devices
    }

    func removeDevice(_ device: DeviceInfo, from vault: VaultInfo) async throws {
        try await engine().call("device-remove", ["vault": vault.id, "device": device.id])
        await refreshSnapshot()
    }

    func approve(code: String, into vault: VaultInfo) async throws -> DeviceInfo {
        struct Approved: Decodable { let device: DeviceInfo }
        pairings += 1
        defer { pairings -= 1 }
        let approved = try await engine().call("pair", ["code": code, "vault": vault.id], as: Approved.self)
        await refreshSnapshot()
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
            await refreshSnapshot()
        } catch let error as DaemonError where error.code == "cancelled" {
        } catch {
            lastSync = error.localizedDescription
        }
    }

    func item(_ item: Item, seed: Bool = false) async throws -> Item {
        struct Got: Decodable { let item: Item }
        var got = try await engine().call("item-get", ["vault": item.vault, "query": [item.id], "otp": seed], as: Got.self).item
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
        await reloadVault(vault)
    }

    func update(_ item: Item, name: String?, fields: [(String, String)], unset: [String]) async throws {
        var arguments: [String: Any] = ["vault": item.vault, "query": [item.id], "fields": fields.map { ["name": $0.0, "value": $0.1] }, "unset": unset]
        if let name { arguments["name"] = name }
        try await engine().call("item-set", arguments)
        await reloadVault(item.vault)
    }

    func setFavorite(_ item: Item, _ favorite: Bool) async throws {
        try await engine().call("item-set", ["vault": item.vault, "query": [item.id], "fields": [[String: String]](), "unset": [String](), "favorite": favorite])
        await reloadVault(item.vault)
    }

    func delete(_ item: Item) async throws {
        try await engine().call("item-remove", ["vault": item.vault, "query": [item.id]])
        await reloadVault(item.vault)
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
        await reloadVault(vault)
        return ImportPreview(reply["report"] as? [String: Any] ?? [:])
    }

    func copySecret(_ fetch: () async throws -> String?) async throws -> Bool {
        let session = generation
        guard let value = try await fetch(), session == generation, phase == .unlocked else { return false }
        Self.copy(value)
        return true
    }

    static func copy(_ value: String, universal: Bool = false, expiresIn seconds: TimeInterval = 45) {
        UIPasteboard.general.setItems([[UIPasteboard.typeAutomatic: value]], options: [.expirationDate: Date().addingTimeInterval(seconds), .localOnly: !universal])
    }
}
