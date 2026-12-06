import Foundation
import LocalAuthentication
import Observation

@MainActor
@Observable
final class PickerModel {
    static let sessionTimeoutSeconds: UInt64 = 60

    enum SingleKind: Equatable {
        case password
        case oneTimeCode
    }

    enum Request: Equatable {
        case passwords(destinations: [AutoFillRequestDestination])
        case oneTimeCodes(destinations: [AutoFillRequestDestination])
        case one(vaultID: String, itemID: String, destination: AutoFillRequestDestination, kind: SingleKind)
        case configuration
    }

    enum Pick: Equatable {
        case password(user: String, password: String)
        case oneTimeCode(String)
        case failed
    }

    enum Phase: Equatable {
        case locked
        case choosing
        case configured(vaultCount: Int)
        case failed(String)
    }

    struct Candidate: Identifiable {
        let vault: OpenAutoFillVault
        let record: AutoFillLoginRecord
        let strictMatch: Bool

        var id: String { AutoFillIdentities.recordID(vaultID: vault.manifest.id, itemID: record.itemId) }

        var savedSitesDisplay: String {
            let hosts = record.origins.map(\.displayHost)
            return hosts.isEmpty ? "No saved website" : hosts.joined(separator: ", ")
        }
    }

    private(set) var phase = Phase.locked
    private(set) var request = Request.configuration
    private(set) var strictCandidates: [Candidate] = []
    private(set) var unmatchedCandidates: [Candidate] = []
    private(set) var showsVaultLabels = false
    var pendingOverride: Candidate?

    private var openVaults: [OpenAutoFillVault] = []
    private var requestToken = UUID()
    private var unlockTask: Task<Void, Never>?
    private var timeoutTask: Task<Void, Never>?
    private var appeared = false
    private let rootURL: URL?

    var cancel: () -> Void = {}
    var finish: () -> Void = {}
    var complete: (Pick) -> Void = { _ in }

    init(rootURL: URL? = nil) {
        self.rootURL = rootURL
    }

    var title: String {
        switch request {
        case let .passwords(destinations): AutoFillMatcher.requestDisplay(destinations)
        case let .oneTimeCodes(destinations): AutoFillMatcher.requestDisplay(destinations)
        case .one, .configuration: "Deadbolt"
        }
    }

    var requestingDisplay: String {
        switch request {
        case let .passwords(destinations), let .oneTimeCodes(destinations):
            return AutoFillMatcher.requestDisplay(destinations)
        case let .one(_, _, destination, _):
            return destination.displayLabel
        case .configuration:
            return "Unknown app or site"
        }
    }

    var searchPrompt: String {
        switch request {
        case .oneTimeCodes: "Search all one-time codes"
        default: "Search all logins"
        }
    }

    var emptySiteMessage: String {
        switch request {
        case .oneTimeCodes: "No one-time codes match \(requestingDisplay)."
        default: "No logins match \(requestingDisplay)."
        }
    }

    var overrideButtonTitle: String {
        switch request {
        case .oneTimeCodes: "Choose Another Code…"
        default: "Choose Another Login…"
        }
    }

    var isOneTimeCodeRequest: Bool {
        switch request {
        case .oneTimeCodes, .one(_, _, _, .oneTimeCode): true
        default: false
        }
    }

    func start(_ request: Request) {
        closeAndWipe()
        requestToken = UUID()
        self.request = request
        if case .configuration = request {
            phase = .configured(vaultCount: AutoFillStore.activeVaults(in: rootURL).count)
            return
        }
        phase = .locked
        if appeared { triggerUnlock() }
    }

    // Face ID prompts require the extension view hierarchy to be on screen.
    func appear() {
        guard !appeared else { return }
        appeared = true
        if case .locked = phase { triggerUnlock() }
    }

    func triggerUnlock() {
        unlockTask?.cancel()
        let token = requestToken
        unlockTask = Task { [weak self] in
            await self?.unlock(token: token)
        }
    }

    func closeAndWipe() {
        requestToken = UUID()
        unlockTask?.cancel()
        unlockTask = nil
        timeoutTask?.cancel()
        timeoutTask = nil
        pendingOverride = nil
        strictCandidates = []
        unmatchedCandidates = []
        for vault in openVaults {
            vault.wipe()
        }
        openVaults = []
    }

    func populateForTesting(request: Request, open: [OpenAutoFillVault]) {
        closeAndWipe()
        self.request = request
        openVaults = open
        showsVaultLabels = open.count > 1
        populate(from: open)
    }

    private func unlock(token: UUID) async {
        do {
            let active = AutoFillStore.activeVaults(in: rootURL)
            if active.isEmpty {
                guard token == requestToken else { return }
                phase = .failed("No vaults are ready for AutoFill yet. Open and unlock Deadbolt once.")
                return
            }
            let targetVaultID: String? = if case let .one(vaultID, _, _, _) = request { vaultID } else { nil }
            let (open, failed) = try await AutoFillStore.unlock(
                reason: "Fill from Deadbolt",
                onlyVaultID: targetVaultID,
                root: rootURL
            )
            guard token == requestToken, !Task.isCancelled else {
                for vault in open { vault.wipe() }
                return
            }
            guard !open.isEmpty else {
                let message = failed.first?.1.localizedDescription
                    ?? "Deadbolt’s AutoFill keys need a refresh. Open and unlock Deadbolt once."
                phase = .failed(message)
                return
            }
            openVaults = open
            showsVaultLabels = open.count > 1
            populate(from: open)
            if case .choosing = phase {
                armTimeout(token: token)
            }
        } catch let error as LAError where [.notInteractive, .userCancel, .systemCancel, .appCancel].contains(error.code) {
            guard token == requestToken else { return }
            phase = .locked
        } catch {
            guard token == requestToken else { return }
            phase = .failed(error.localizedDescription)
        }
    }

    private func armTimeout(token: UUID) {
        timeoutTask?.cancel()
        let seconds = Self.sessionTimeoutSeconds
        timeoutTask = Task { [weak self] in
            try? await Task.sleep(for: .seconds(seconds))
            guard !Task.isCancelled, let self, self.requestToken == token else { return }
            self.cancel()
        }
    }

    private func populate(from open: [OpenAutoFillVault]) {
        switch request {
        case let .passwords(destinations):
            var strict: [Candidate] = []
            var unmatched: [Candidate] = []
            for vault in open {
                for record in vault.entries where record.hasPassword {
                    let isStrict = AutoFillMatcher.matches(origins: record.origins, destinations: destinations)
                    let candidate = Candidate(vault: vault, record: record, strictMatch: isStrict)
                    if isStrict { strict.append(candidate) } else { unmatched.append(candidate) }
                }
            }
            strictCandidates = strict
            unmatchedCandidates = unmatched
            phase = .choosing
        case let .oneTimeCodes(destinations):
            var strict: [Candidate] = []
            var unmatched: [Candidate] = []
            for vault in open {
                for record in vault.entries where record.hasTotp {
                    let isStrict = AutoFillMatcher.matches(origins: record.origins, destinations: destinations)
                    let candidate = Candidate(vault: vault, record: record, strictMatch: isStrict)
                    if isStrict { strict.append(candidate) } else { unmatched.append(candidate) }
                }
            }
            strictCandidates = strict
            unmatchedCandidates = unmatched
            phase = .choosing
        case let .one(vaultID, itemID, destination, _):
            guard let vault = open.first(where: { $0.manifest.id == vaultID }),
                  let record = vault.entries.first(where: { $0.itemId == itemID }) else {
                phase = .failed("That item is no longer in Deadbolt.")
                return
            }
            guard AutoFillMatcher.matches(origins: record.origins, destinations: [destination]) else {
                phase = .failed("That login no longer matches \(destination.displayLabel).")
                return
            }
            release(Candidate(vault: vault, record: record, strictMatch: true), confirmedOverride: false)
        case .configuration:
            phase = .configured(vaultCount: open.count)
        }
    }

    func select(_ candidate: Candidate) {
        if candidate.strictMatch {
            release(candidate, confirmedOverride: false)
        } else {
            pendingOverride = candidate
        }
    }

    func confirmOverride() {
        guard let candidate = pendingOverride else { return }
        pendingOverride = nil
        release(candidate, confirmedOverride: true)
    }

    func cancelOverride() {
        pendingOverride = nil
    }

    private func release(_ candidate: Candidate, confirmedOverride: Bool) {
        if !candidate.strictMatch && !confirmedOverride {
            pendingOverride = candidate
            return
        }
        do {
            try AutoFillStore.verifyActiveMembership(
                vaultID: candidate.vault.manifest.id,
                generationID: candidate.vault.manifest.generationId,
                root: rootURL
            )
            if isOneTimeCodeRequest {
                guard let code = try candidate.record.totpCode() else {
                    phase = .failed("This login has no one-time code.")
                    return
                }
                complete(.oneTimeCode(code))
            } else {
                guard let password = candidate.record.passwordString() else {
                    phase = .failed("This login has no password.")
                    return
                }
                complete(.password(user: candidate.record.username, password: password))
            }
        } catch {
            phase = .failed(error.localizedDescription)
        }
    }
}
