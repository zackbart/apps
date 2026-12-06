import AuthenticationServices
import Foundation

@MainActor
final class AutoFillCoordinator {
    private static let installKey = "deadbolt.autofill.installId"

    private let installID: String
    private var summariesByVault: [String: [AutoFillIdentitySummary]] = [:]
    private var debounceTask: Task<Void, Never>?
    private var refreshTask: Task<Void, Never>?
    private(set) var lastError: String?

    init() {
        let defaults = UserDefaults.standard
        if let existing = defaults.string(forKey: Self.installKey), !existing.isEmpty {
            installID = existing
            if let manifest = AutoFillStore.readManifest(), manifest.installId != existing {
                try? AutoFillStore.wipeAll()
                Task { await AutoFillIdentities.clear() }
            }
        } else {
            let fresh = UUID().uuidString.lowercased()
            try? AutoFillStore.wipeAll()
            Task { await AutoFillIdentities.clear() }
            defaults.set(fresh, forKey: Self.installKey)
            installID = fresh
        }
    }

    func refreshNow(daemon: Daemon, vaults: [VaultInfo], revision: UInt64) {
        debounceTask?.cancel()
        debounceTask = nil
        startRefresh(daemon: daemon, vaults: vaults, revision: revision)
    }

    func scheduleRefresh(daemon: Daemon, vaults: [VaultInfo], revision: UInt64, delay: Duration = .milliseconds(250)) {
        debounceTask?.cancel()
        debounceTask = Task { [weak self] in
            try? await Task.sleep(for: delay)
            guard !Task.isCancelled, let self else { return }
            self.debounceTask = nil
            self.startRefresh(daemon: daemon, vaults: vaults, revision: revision)
        }
    }

    func handleDisabledCleanup() async {
        debounceTask?.cancel()
        debounceTask = nil
        refreshTask?.cancel()
        refreshTask = nil
        summariesByVault = [:]
        lastError = nil
        try? AutoFillStore.wipeAll()
        await AutoFillIdentities.clear()
    }

    func revokeRemovedVaults(activeVaults: [VaultInfo]) async {
        let activeIDs = Set(activeVaults.filter(\.member).map(\.id))
        let removed = (try? AutoFillStore.pruneVaults(keeping: activeIDs, installID: installID)) ?? false
        for id in Array(summariesByVault.keys) where !activeIDs.contains(id) {
            summariesByVault.removeValue(forKey: id)
        }
        if removed {
            if summariesByVault.isEmpty {
                await AutoFillIdentities.clear()
            } else {
                await AutoFillIdentities.publish(summariesByVault: summariesByVault)
            }
        }
    }

    func cancelAndClear() {
        debounceTask?.cancel()
        debounceTask = nil
        refreshTask?.cancel()
        refreshTask = nil
        summariesByVault = [:]
    }

    private func startRefresh(daemon: Daemon, vaults: [VaultInfo], revision: UInt64) {
        refreshTask?.cancel()
        refreshTask = Task { [weak self] in
            guard let self else { return }
            await self.performRefresh(daemon: daemon, vaults: vaults, revision: revision)
        }
    }

    static func isCredentialProviderEnabled() async -> Bool {
        if await ASCredentialIdentityStore.shared.state().isEnabled {
            return true
        }
        #if targetEnvironment(simulator)
        return ProcessInfo.processInfo.environment["DEADBOLT_SIM_AUTOFILL_FORCE_ENABLED"] == "1"
        #else
        return false
        #endif
    }

    private func performRefresh(daemon: Daemon, vaults: [VaultInfo], revision: UInt64) async {
        let isEnabled = await Self.isCredentialProviderEnabled()
        guard !Task.isCancelled else { return }
        guard isEnabled else {
            await handleDisabledCleanup()
            return
        }

        let activeVaults = vaults.filter(\.member)
        let activeIDs = Set(activeVaults.map(\.id))
        do {
            _ = try AutoFillStore.pruneVaults(keeping: activeIDs, installID: installID)
        } catch {
            lastError = error.localizedDescription
        }
        for id in Array(summariesByVault.keys) where !activeIDs.contains(id) {
            summariesByVault.removeValue(forKey: id)
        }
        guard !activeVaults.isEmpty else {
            lastError = nil
            await AutoFillIdentities.clear()
            return
        }

        var firstError: String?
        let installID = self.installID
        for vault in activeVaults {
            guard !Task.isCancelled else { return }
            do {
                let entries = try await Self.fetchLoginEntries(daemon: daemon, vaultID: vault.id)
                defer {
                    for entry in entries {
                        entry.password?.wipe()
                        entry.totpSecret?.wipe()
                    }
                }
                guard !Task.isCancelled else { return }
                let summaries = entries
                    .filter { $0.hasPassword || $0.hasTotp }
                    .map {
                        AutoFillIdentitySummary(
                            itemId: $0.itemId,
                            title: $0.title,
                            username: $0.username,
                            origins: $0.origins,
                            hasPassword: $0.hasPassword,
                            hasTotp: $0.hasTotp
                        )
                    }
                _ = try await Task.detached(priority: .utility) {
                    try AutoFillStore.commitVault(
                        vaultID: vault.id,
                        vaultName: vault.name,
                        revision: revision,
                        entries: entries,
                        installID: installID
                    )
                }.value
                summariesByVault[vault.id] = summaries
            } catch is CancellationError {
                return
            } catch {
                if firstError == nil { firstError = error.localizedDescription }
            }
        }
        guard !Task.isCancelled else { return }
        lastError = firstError
        await AutoFillIdentities.publish(summariesByVault: summariesByVault)
    }

    nonisolated static func buildLoginInput(from item: Item) -> AutoFillLoginInput? {
        guard item.kind == "login" else { return nil }
        var seenOrigins = Set<AutoFillOrigin>()
        let origins = item.fields
            .filter { $0.kind == "url" }
            .compactMap { AutoFillMatcher.parseSavedURL($0.value) }
            .filter { seenOrigins.insert($0).inserted }

        let passwordField = item.fields.first { $0.name == "password" && $0.kind == "secret" && !$0.value.isEmpty }
        let otpField = item.fields.first { $0.name == "otp" && $0.kind == "otp" && !$0.value.isEmpty }
            ?? item.fields.first { $0.kind == "otp" && !$0.value.isEmpty }

        let passwordBuffer = passwordField.map { WipeableData(utf8: $0.value) }
        let totpBuffer = otpField.map { WipeableData(utf8: $0.value) }
        guard passwordBuffer != nil || totpBuffer != nil else { return nil }

        return AutoFillLoginInput(
            itemId: item.id,
            title: item.label,
            username: item.value("username"),
            origins: origins,
            password: passwordBuffer,
            totpSecret: totpBuffer
        )
    }

    nonisolated private static func fetchLoginEntries(daemon: Daemon, vaultID: String) async throws -> [AutoFillLoginInput] {
        struct Listing: Decodable { let items: [Item] }
        struct Got: Decodable { let item: Item }

        let listing = try await daemon.call("item-list", ["vault": vaultID, "query": [String]()], as: Listing.self)
        let loginIDs = listing.items.filter { $0.kind == "login" }.map(\.id)
        guard !loginIDs.isEmpty else { return [] }

        let maxConcurrent = 8
        return try await withThrowingTaskGroup(of: AutoFillLoginInput?.self) { group in
            var results: [AutoFillLoginInput] = []
            results.reserveCapacity(loginIDs.count)
            var index = 0
            while index < min(maxConcurrent, loginIDs.count) {
                let id = loginIDs[index]
                index += 1
                group.addTask {
                    try Task.checkCancellation()
                    let got = try await daemon.call("item-get", ["vault": vaultID, "query": [id], "otp": true], as: Got.self).item
                    return buildLoginInput(from: got)
                }
            }
            while let next = try await group.next() {
                if let entry = next {
                    results.append(entry)
                }
                if index < loginIDs.count {
                    let id = loginIDs[index]
                    index += 1
                    group.addTask {
                        try Task.checkCancellation()
                        let got = try await daemon.call("item-get", ["vault": vaultID, "query": [id], "otp": true], as: Got.self).item
                        return buildLoginInput(from: got)
                    }
                }
            }
            return results
        }
    }
}
