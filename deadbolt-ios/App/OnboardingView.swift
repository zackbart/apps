import SwiftUI
import UIKit

enum VaultName {
    static func problem(_ name: String) -> String? {
        let bytes = Array(name.utf8)
        guard (1...64).contains(bytes.count) else { return "Use 1 to 64 characters." }
        guard bytes[0] >= 97, bytes[0] <= 122 else { return "Start with a lowercase letter." }
        guard bytes.allSatisfy({ (97...122).contains($0) || (48...57).contains($0) || $0 == 45 || $0 == 95 }) else {
            return "Use lowercase letters, digits, - and _."
        }
        return nil
    }
}

struct OnboardingView: View {
    enum Mode: Hashable { case create, join }
    @State private var mode: Mode?
    @ScaledMetric(relativeTo: .largeTitle) private var hero = 36.0

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 28) {
                    BoltMark().padding(.top, 45)
                    VStack(alignment: .leading, spacing: 12) {
                        Text("Deadbolt").font(.system(.largeTitle, design: .rounded, weight: .bold))
                        Text("A place for\nyour private life.").font(.system(size: hero, weight: .medium, design: .serif))
                        Text("Vaults live on your devices and sync directly between them, end to end encrypted.").foregroundStyle(Theme.secondary)
                    }
                    PrimaryButton(title: "Join from another device", working: false) { mode = .join }
                        .accessibilityIdentifier("onboarding-join")
                    Button { mode = .create } label: { Text("Create a new vault").frame(maxWidth: .infinity).padding(10) }
                        .accessibilityIdentifier("onboarding-create")
                }.padding(.horizontal, 28).frame(maxWidth: 620).frame(maxWidth: .infinity)
            }
            .background(Theme.background)
            .navigationDestination(item: $mode) { mode in SetupForm(mode: mode) }
        }
    }
}

struct SetupForm: View {
    let mode: OnboardingView.Mode
    @EnvironmentObject var store: VaultStore
    @State private var deviceName = UIDevice.current.name
    @State private var vaultName = "personal"
    @State private var passphrase = ""
    @State private var confirmation = ""
    @State private var error: String?
    @State private var working = false

    private var vaultProblem: String? { mode == .create ? VaultName.problem(vaultName) : nil }
    private var joining: Bool { mode == .join && store.join?.isLive == true }
    private var ready: Bool {
        !working && !joining && !deviceName.trimmingCharacters(in: .whitespaces).isEmpty && passphrase.count >= 8 && passphrase == confirmation && vaultProblem == nil
    }
    private var joinProblem: String? {
        switch store.join?.state {
        case .failed(let message)?: message
        case .interrupted?: "Pairing stopped because Deadbolt was in the background too long. Get a new code and keep Deadbolt open until the other device approves it."
        default: nil
        }
    }

    var body: some View {
        Form {
            if mode == .join, case .waiting(let code, let expires)? = store.join?.state {
                PairingCodeSection(code: code, vault: nil, expires: expires)
            } else if mode == .join, case .starting? = store.join?.state {
                Section { HStack { ProgressView(); Text("Getting a pairing code…").foregroundStyle(Theme.secondary) } }.listRowBackground(Theme.surface)
            } else {
                Section {
                    TextField("Device name", text: $deviceName).accessibilityIdentifier("device-name")
                    if mode == .create {
                        TextField("Vault name", text: $vaultName).textInputAutocapitalization(.never).autocorrectionDisabled().accessibilityIdentifier("vault-name")
                    }
                } footer: {
                    if let vaultProblem { Text(vaultProblem).foregroundStyle(.orange) }
                    else { Text(mode == .create ? "Other devices show this name. Vault names use lowercase letters, digits, - and _." : "Your other devices show this name.") }
                }.listRowBackground(Theme.surface)
                Section {
                    SecureField("Passphrase", text: $passphrase).textContentType(.newPassword).privacySensitive().accessibilityIdentifier("new-passphrase")
                    SecureField("Confirm passphrase", text: $confirmation).textContentType(.newPassword).privacySensitive().accessibilityIdentifier("confirm-passphrase")
                } footer: {
                    Text("Unlocks Deadbolt on this iPhone. At least 8 characters; Deadbolt can’t recover it.")
                }.listRowBackground(Theme.surface)
                if let message = error ?? (mode == .join ? joinProblem : nil) {
                    Section { Text(message).foregroundStyle(.orange) }.listRowBackground(Theme.surface)
                }
                Section {
                    Button(action: submit) {
                        HStack { Text(mode == .create ? "Create vault" : joinProblem == nil ? "Get pairing code" : "Get a new code"); Spacer(); if working { ProgressView() } }
                    }.disabled(!ready).accessibilityIdentifier("setup-submit")
                }.listRowBackground(Theme.surface)
            }
        }
        .scrollContentBackground(.hidden).background(Theme.background)
        .navigationTitle(mode == .create ? "New vault" : "Join a vault").navigationBarTitleDisplayMode(.inline)
        .onDisappear { if mode == .join, store.phase == .setup { store.cancelJoin() } }
    }

    private func submit() {
        guard ready else { return }
        error = nil
        let name = deviceName.trimmingCharacters(in: .whitespaces)
        let secret = passphrase
        if mode == .join {
            store.clearJoin()
            store.startJoin(deviceName: name, passphrase: secret)
            return
        }
        working = true
        let vault = vaultName
        Task {
            defer { working = false }
            do { try await store.setUp(passphrase: secret, deviceName: name, vaultName: vault) }
            catch { self.error = error.localizedDescription }
        }
    }
}

struct PairingCodeSection: View {
    let code: String
    let vault: String?
    let expires: Date
    @State private var copied = false

    private var command: String { "deadbolt approve \(code)" + (vault.map { " --vault \($0)" } ?? "") }

    var body: some View {
        Section {
            VStack(alignment: .leading, spacing: 14) {
                Text(code).font(.system(.title2, design: .monospaced, weight: .semibold)).foregroundStyle(Theme.accent)
                    .accessibilityIdentifier("pairing-code")
                Text(vault == nil ? "On a device that already has the vault, run this, adding --vault <name> if it holds more than one:" : "On a device that already has the vault, run:").font(.callout).foregroundStyle(Theme.secondary)
                Text(command).font(.callout.monospaced())
                ViewThatFits(in: .horizontal) {
                    HStack(spacing: 20) { copyButton; shareButton }
                    VStack(alignment: .leading, spacing: 12) { copyButton; shareButton }
                }
                TimelineView(.periodic(from: .now, by: 1)) { context in
                    let left = max(0, Int(expires.timeIntervalSince(context.date).rounded(.up)))
                    HStack { ProgressView(); Text(left > 0 ? "Waiting for approval · expires in \(left / 60):\(String(format: "%02d", left % 60))" : "Code expired").monospacedDigit().foregroundStyle(Theme.secondary) }
                }
            }.padding(.vertical, 8)
        } header: { Text("Pairing code") } footer: {
            Text("Or approve it in Deadbolt on that device. The code works once. Keep Deadbolt open on this iPhone until it’s approved; pairing stops if Deadbolt stays in the background.")
        }.listRowBackground(Theme.surface)
    }

    private var copyButton: some View {
        Button { VaultStore.copy(command, universal: true, expiresIn: max(30, expires.timeIntervalSinceNow)); copied = true } label: {
            Label(copied ? "Copied" : "Copy Command", systemImage: copied ? "checkmark" : "doc.on.doc")
        }.buttonStyle(.borderless)
    }

    private var shareButton: some View {
        ShareLink(item: command) { Label("Share", systemImage: "square.and.arrow.up") }.buttonStyle(.borderless)
    }
}
