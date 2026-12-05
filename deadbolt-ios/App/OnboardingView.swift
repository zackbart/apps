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
    @State private var code: String?
    @State private var task: Task<Void, Never>?

    private var vaultProblem: String? { mode == .create ? VaultName.problem(vaultName) : nil }
    private var ready: Bool {
        !working && !deviceName.trimmingCharacters(in: .whitespaces).isEmpty && passphrase.count >= 8 && passphrase == confirmation && vaultProblem == nil
    }

    var body: some View {
        Form {
            if let code {
                PairingCodeSection(code: code, vault: nil)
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
            }
            if let error { Section { Text(error).foregroundStyle(.orange) }.listRowBackground(Theme.surface) }
            if code == nil {
                Section {
                    Button(action: submit) {
                        HStack { Text(mode == .create ? "Create vault" : "Get pairing code"); Spacer(); if working { ProgressView() } }
                    }.disabled(!ready).accessibilityIdentifier("setup-submit")
                }.listRowBackground(Theme.surface)
            } else {
                Section { HStack { ProgressView(); Text("Waiting for approval…").foregroundStyle(Theme.secondary) } }.listRowBackground(Theme.surface)
            }
        }
        .scrollContentBackground(.hidden).background(Theme.background)
        .navigationTitle(mode == .create ? "New vault" : "Join a vault").navigationBarTitleDisplayMode(.inline)
        .onDisappear { task?.cancel() }
    }

    private func submit() {
        guard ready else { return }
        working = true
        error = nil
        let name = deviceName.trimmingCharacters(in: .whitespaces)
        let secret = passphrase
        let vault = vaultName
        task = Task {
            defer { working = false; code = nil }
            do {
                if mode == .create { try await store.setUp(passphrase: secret, deviceName: name, vaultName: vault) }
                else { _ = try await store.join(deviceName: name, passphrase: secret) { code = $0 } }
            } catch is CancellationError {
            } catch {
                self.error = error.localizedDescription
            }
        }
    }
}

struct PairingCodeSection: View {
    let code: String
    let vault: String?

    private var command: String { "deadbolt approve \(code)" + (vault.map { " --vault \($0)" } ?? "") }

    var body: some View {
        Section {
            VStack(alignment: .leading, spacing: 14) {
                Text(code).font(.system(.title2, design: .monospaced, weight: .semibold)).foregroundStyle(Theme.accent)
                    .textSelection(.enabled).accessibilityIdentifier("pairing-code")
                Text(vault == nil ? "On a device that already has the vault, run this, adding --vault <name> if it holds more than one:" : "On a device that already has the vault, run:").font(.callout).foregroundStyle(Theme.secondary)
                Text(command).font(.callout.monospaced()).textSelection(.enabled)
                Button { VaultStore.copy(command) } label: { Label("Copy command", systemImage: "doc.on.doc") }.buttonStyle(.borderless)
            }.padding(.vertical, 8)
        } header: { Text("Pairing code") } footer: {
            Text("Or approve it in Deadbolt on that device. The code works once and expires in 5 minutes. Keep this screen open.")
        }.listRowBackground(Theme.surface)
    }
}
