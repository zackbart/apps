import SwiftUI

@main
struct DeadboltApp: App {
    @StateObject private var store = VaultStore()
    @Environment(\.scenePhase) private var scenePhase

    var body: some Scene {
        WindowGroup {
            RootView()
                .environmentObject(store)
                .preferredColorScheme(.dark)
                .tint(Theme.accent)
                .overlay { if scenePhase != .active { Theme.background.ignoresSafeArea().overlay { BoltMark() }.accessibilityLabel("Vault protected") } }
                .onChange(of: scenePhase) { _, phase in
                    if phase == .background { store.lock() }
                    if phase == .active, store.phase == .unlocked { Task { await store.sync() } }
                }
        }
    }
}

enum Theme {
    static let background = Color(red: 0.075, green: 0.085, blue: 0.083)
    static let surface = Color(red: 0.12, green: 0.135, blue: 0.13)
    static let accent = Color(red: 0.76, green: 0.84, blue: 0.55)
    static let ink = Color(red: 0.94, green: 0.93, blue: 0.87)
    static let secondary = Color(red: 0.64, green: 0.68, blue: 0.64)
}

struct BoltMark: View {
    var body: some View {
        ZStack {
            RoundedRectangle(cornerRadius: 25).fill(Theme.surface)
            RoundedRectangle(cornerRadius: 14).stroke(Theme.secondary.opacity(0.35), lineWidth: 1).padding(12)
            HStack(spacing: 0) {
                RoundedRectangle(cornerRadius: 3).fill(Theme.accent).frame(width: 32, height: 13)
                RoundedRectangle(cornerRadius: 4).fill(Theme.ink).frame(width: 20, height: 34)
            }
        }.frame(width: 90, height: 90).accessibilityHidden(true)
    }
}

struct PrimaryButton: View {
    let title: String
    let working: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack { Text(title); Spacer(); if working { ProgressView().tint(Theme.background) } else { Image(systemName: "arrow.right") } }
                .fontWeight(.semibold).padding(18).foregroundStyle(Theme.background)
                .background(Theme.accent, in: RoundedRectangle(cornerRadius: 14))
        }
    }
}

struct RootView: View {
    @EnvironmentObject var store: VaultStore

    var body: some View {
        Group {
            switch store.phase {
            case .starting:
                VStack(spacing: 24) { BoltMark(); ProgressView("Opening Deadbolt…").tint(Theme.accent) }.frame(maxWidth: .infinity, maxHeight: .infinity)
            case .failed(let message):
                ContentUnavailableView { Label("Deadbolt couldn’t open", systemImage: "lock.trianglebadge.exclamationmark") } description: { Text(message + "\nClose and reopen the app to try again.") }
            case .setup:
                OnboardingView()
            case .locked:
                UnlockView()
            case .unlocked:
                VaultBrowser()
            }
        }
        .foregroundStyle(Theme.ink)
        .background(Theme.background.ignoresSafeArea())
        .sheet(item: Binding(get: { store.pendingKits.first }, set: { if $0 == nil, !store.pendingKits.isEmpty { store.pendingKits.removeFirst() } })) { created in
            RecoveryKitView(created: created) { store.pendingKits.removeAll { $0.id == created.id } }
        }
        .alert("Deadbolt", isPresented: Binding(get: { store.notice != nil }, set: { if !$0 { store.notice = nil } })) { Button("OK") { store.notice = nil } } message: { Text(store.notice ?? "") }
    }
}

struct UnlockView: View {
    @EnvironmentObject var store: VaultStore
    @State private var passphrase = ""
    @State private var error: String?
    @State private var working = false
    @FocusState private var focused: Bool
    @Environment(\.scenePhase) private var scenePhase
    private let quickUnlock = QuickUnlock.isEnabled
    @ScaledMetric(relativeTo: .largeTitle) private var hero = 36.0

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 28) {
                BoltMark().padding(.top, 45)
                VStack(alignment: .leading, spacing: 12) {
                    Text("Deadbolt").font(.system(.largeTitle, design: .rounded, weight: .bold))
                    Text("Your vaults.\nWithin reach.").font(.system(size: hero, weight: .medium, design: .serif))
                    if let name = store.device?.name { Text("Unlock \(name).").foregroundStyle(Theme.secondary) }
                }
                if store.upgradePending {
                    Text("Deadbolt has a new engine. Unlock once with the master password you used before. Deadbolt moves your vault over, keeps every item, and then shows a new recovery kit for it.")
                        .font(.callout).foregroundStyle(Theme.secondary)
                        .accessibilityIdentifier("upgrade-notice")
                }
                SecureField("Passphrase", text: $passphrase)
                    .textContentType(.password).privacySensitive().focused($focused).submitLabel(.go).onSubmit(unlock)
                    .accessibilityIdentifier("passphrase")
                    .padding(20).background(Theme.surface, in: RoundedRectangle(cornerRadius: 16)).disabled(working)
                if let error { Text(error).foregroundStyle(.orange).font(.callout) }
                PrimaryButton(title: "Unlock", working: working, action: unlock).disabled(working || passphrase.isEmpty)
                if quickUnlock {
                    Button { run { try await store.unlockWithBiometrics() } } label: {
                        Label("Use \(QuickUnlock.biometryName)", systemImage: "faceid").frame(maxWidth: .infinity).padding(10)
                    }.disabled(working)
                }
            }.padding(.horizontal, 28).frame(maxWidth: 620).frame(maxWidth: .infinity)
        }
        .scrollDismissesKeyboard(.interactively)
        .task { if quickUnlock { run { try await store.unlockWithBiometrics() } } }
        .onChange(of: scenePhase) { _, phase in if phase == .background { passphrase = "" } }
    }

    private func unlock() {
        guard !passphrase.isEmpty else { return }
        let entered = passphrase
        run { try await store.unlock(passphrase: entered); passphrase = "" }
    }

    private func run(_ action: @escaping () async throws -> Void) {
        guard !working else { return }
        working = true
        error = nil
        focused = false
        Task {
            defer { working = false }
            do { try await action() } catch let failure as DaemonError where failure.code == "cancelled" { } catch { self.error = error.localizedDescription }
        }
    }
}

struct RecoveryKitView: View {
    let created: CreatedVault
    let done: () -> Void
    @State private var copied = false
    @State private var confirmed = false

    private var words: [String] { created.recoveryKit.split(whereSeparator: \.isWhitespace).map(String.init) }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    Text("Recovery kit for \(created.vault.name)").font(.system(.title, design: .serif, weight: .medium))
                    if created.upgraded {
                        Text("Deadbolt moved this vault to its new engine under the same passphrase. It now has a new recovery kit.")
                            .foregroundStyle(Theme.secondary)
                    }
                    Text("These 24 words can rebuild this vault if you lose every device. Deadbolt shows them only now. Write them down or store them somewhere safe and offline.")
                        .foregroundStyle(Theme.secondary)
                    LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible())], alignment: .leading, spacing: 10) {
                        ForEach(Array(words.enumerated()), id: \.offset) { index, word in
                            HStack(spacing: 8) {
                                Text("\(index + 1)").font(.caption.monospacedDigit()).foregroundStyle(Theme.secondary).frame(width: 22, alignment: .trailing)
                                Text(word).font(.body.monospaced())
                            }
                        }
                    }
                    .privacySensitive()
                    .padding(18).background(Theme.surface, in: RoundedRectangle(cornerRadius: 16))
                    Button { VaultStore.copy(created.recoveryKit); copied = true } label: {
                        Label(copied ? "Copied for 45 seconds" : "Copy words", systemImage: copied ? "checkmark" : "doc.on.doc")
                    }
                    Toggle("I saved my recovery kit", isOn: $confirmed)
                }.padding(24)
            }
            .background(Theme.background)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done", action: done).disabled(!confirmed) } }
            .interactiveDismissDisabled()
        }
    }
}
