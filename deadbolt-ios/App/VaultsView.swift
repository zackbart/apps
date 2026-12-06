import SwiftUI

struct VaultsView: View {
    @EnvironmentObject var store: VaultStore
    @Environment(\.dismiss) private var dismiss
    @State private var creating = false
    @State private var joining = false
    @State private var joiningSeveral = false

    var body: some View {
        List {
            Section {
                ForEach(store.vaults) { vault in
                    NavigationLink(value: vault) {
                        HStack {
                            VStack(alignment: .leading, spacing: 3) {
                                Text(store.vaultLabel(vault.id)).font(.headline)
                                Text(vault.members == 1 ? "Only this iPhone" : "\(vault.members) devices").font(.caption).foregroundStyle(Theme.secondary)
                            }
                            Spacer()
                            if vault.default { Text("Default").font(.caption.weight(.medium)).foregroundStyle(Theme.accent) }
                            if vault.error != nil { Image(systemName: "exclamationmark.triangle").foregroundStyle(.orange) }
                        }
                    }
                }
            } header: { Text("Vaults on this iPhone") } footer: {
                Text("New items go to the default vault. Each vault syncs only with the devices that belong to it.")
            }.listRowBackground(Theme.surface)
            Section {
                Button { creating = true } label: { Label("New Vault", systemImage: "plus") }.accessibilityIdentifier("new-vault")
                Button { joining = true } label: { Label("Join a Vault from Another Device", systemImage: "laptopcomputer.and.iphone") }.accessibilityIdentifier("join-vault")
                Button { joiningSeveral = true } label: { Label("Join Several Vaults", systemImage: "square.stack.3d.down.right") }.accessibilityIdentifier("join-several")
            }.listRowBackground(Theme.surface)
            if let device = store.device {
                Section("This iPhone") {
                    LabeledContent("Name", value: device.displayName)
                    LabeledContent("Device ID", value: String(device.id.prefix(12))).font(.callout.monospaced())
                }.listRowBackground(Theme.surface)
            }
        }
        .scrollContentBackground(.hidden).background(Theme.background)
        .navigationTitle("Vaults").navigationBarTitleDisplayMode(.inline)
        .navigationDestination(for: VaultInfo.self) { vault in VaultDetailView(id: vault.id) }
        .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        .sheet(isPresented: $creating) { NewVaultView() }
        .sheet(isPresented: $joining) { NavigationStack { JoinVaultView() } }
        .sheet(isPresented: $joiningSeveral) { NavigationStack { BatchJoinView() } }
    }
}

struct VaultDetailView: View {
    @EnvironmentObject var store: VaultStore
    @Environment(\.dismiss) private var dismiss
    let id: String
    @State private var devices: [DeviceInfo] = []
    @State private var loading = true
    @State private var renaming = false
    @State private var newName = ""
    @State private var approving = false
    @State private var removing: DeviceInfo?
    @State private var error: String?

    private var vault: VaultInfo? { store.vaults.first { $0.id == id } }

    var body: some View {
        List {
            if let vault {
                if let problem = vault.error {
                    Section { Label(problem, systemImage: "exclamationmark.triangle").foregroundStyle(.orange) }.listRowBackground(Theme.surface)
                }
                Section {
                    LabeledContent("Name", value: vault.name)
                    Button("Rename…") { newName = vault.name; renaming = true }
                    if vault.default {
                        Label("Default vault", systemImage: "star.fill").foregroundStyle(Theme.accent)
                    } else {
                        Button("Make Default") { run { try await store.makeDefault(vault) } }
                    }
                }.listRowBackground(Theme.surface)
                Section {
                    if loading && devices.isEmpty { ProgressView() }
                    ForEach(devices) { device in
                        HStack {
                            Circle().fill(device.connected || device.this ? Theme.accent : Theme.secondary.opacity(0.4)).frame(width: 8, height: 8)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(device.displayName + (device.this ? " (this iPhone)" : ""))
                                Text(subtitle(device)).font(.caption).foregroundStyle(Theme.secondary)
                            }
                        }
                        .swipeActions { if !device.this { Button("Remove", role: .destructive) { removing = device } } }
                    }
                    Button { approving = true } label: { Label("Add a Device", systemImage: "plus") }
                } header: { Text("Devices") } footer: {
                    Text("Removing a device rotates the vault’s keys so it can’t read new changes. Change passwords it could already see.")
                }.listRowBackground(Theme.surface)
            }
            if let error { Section { Text(error).foregroundStyle(.orange) }.listRowBackground(Theme.surface) }
        }
        .scrollContentBackground(.hidden).background(Theme.background)
        .navigationTitle(store.vaultLabel(id)).navigationBarTitleDisplayMode(.inline)
        .task(id: vault?.members) { await loadDevices() }
        .refreshable { await loadDevices() }
        .alert("Rename vault", isPresented: $renaming) {
            TextField("Name", text: $newName).textInputAutocapitalization(.never).autocorrectionDisabled()
            Button("Rename") {
                guard let vault else { return }
                let target = newName
                if let problem = VaultName.problem(target) { error = problem; return }
                run { try await store.renameVault(vault, to: target); dismiss() }
            }
            Button("Cancel", role: .cancel) { }
        } message: { Text("Lowercase letters, digits, - and _. Every device in the vault sees the new name.") }
        .confirmationDialog("Remove \(removing?.displayName ?? "device")?", isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }), titleVisibility: .visible) {
            Button("Remove from \(store.vaultLabel(id))", role: .destructive) {
                guard let device = removing, let vault else { return }
                run { try await store.removeDevice(device, from: vault); await loadDevices() }
            }
        }
        .sheet(isPresented: $approving, onDismiss: { Task { await loadDevices() } }) { if let vault { ApproveDeviceView(vault: vault) } }
    }

    private func subtitle(_ device: DeviceInfo) -> String {
        if device.this { return "Online" }
        if device.connected { return "Connected" }
        if let seen = device.lastSeen { return "Last seen " + seen.formatted(.relative(presentation: .named)) }
        return "Not seen yet"
    }

    private func loadDevices() async {
        guard let vault else { return }
        loading = true
        defer { loading = false }
        do { devices = try await store.devices(in: vault).sorted { ($0.this ? 0 : 1, $0.displayName) < ($1.this ? 0 : 1, $1.displayName) } }
        catch { self.error = error.localizedDescription }
    }

    private func run(_ action: @escaping () async throws -> Void) {
        error = nil
        Task { do { try await action() } catch { self.error = error.localizedDescription } }
    }
}

struct NewVaultView: View {
    @EnvironmentObject var store: VaultStore
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @State private var working = false
    @State private var error: String?
    @State private var createdID: String?

    var body: some View {
        if let createdID, let created = store.pendingKits.first(where: { $0.id == createdID }) {
            RecoveryKitView(created: created) { store.finishKit(created.id); dismiss() }
                .onDisappear { if store.inlineKit == created.id { store.inlineKit = nil } }
        } else {
            form
        }
    }

    private var form: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("Name", text: $name).textInputAutocapitalization(.never).autocorrectionDisabled().accessibilityIdentifier("new-vault-name")
                } footer: {
                    Text(name.isEmpty ? "For example work or family. Lowercase letters, digits, - and _." : VaultName.problem(name) ?? "Only this iPhone belongs to it until you add devices. You’ll get its recovery kit next.")
                }.listRowBackground(Theme.surface)
                if let error { Section { Text(error).foregroundStyle(.orange) }.listRowBackground(Theme.surface) }
            }
            .scrollContentBackground(.hidden).background(Theme.background)
            .navigationTitle("New Vault").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(working ? "Creating…" : "Create") {
                        working = true
                        Task {
                            defer { working = false }
                            do { createdID = try await store.createVault(name: name).id } catch { self.error = error.localizedDescription }
                        }
                    }.disabled(working || VaultName.problem(name) != nil)
                }
            }
        }
    }
}

struct ApproveDeviceView: View {
    @EnvironmentObject var store: VaultStore
    @Environment(\.dismiss) private var dismiss
    let vault: VaultInfo
    @State private var code = ""
    @State private var started: Date?
    @State private var task: Task<Void, Never>?
    @State private var error: String?
    @State private var approved: DeviceInfo?

    private var entered: String { code.trimmingCharacters(in: .whitespacesAndNewlines).lowercased().split(whereSeparator: { $0 == " " || $0 == "-" }).joined(separator: "-") }
    private var complete: Bool { entered.split(separator: "-").count >= 5 }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    LabeledContent("Vault", value: vault.name)
                    LabeledContent("Vault ID", value: String(vault.id.prefix(12))).font(.callout.monospaced())
                } footer: {
                    Text("The device showing the code joins this vault and can read everything in it.")
                }.listRowBackground(Theme.surface)
                if let approved {
                    Section {
                        Label("\(approved.displayName) joined \(vault.name).", systemImage: "checkmark.circle.fill").foregroundStyle(Theme.accent)
                        LabeledContent("Device ID", value: String(approved.id.prefix(12))).font(.callout.monospaced())
                    } footer: {
                        Text("If you don’t recognize this device, remove it from the vault now.")
                    }.listRowBackground(Theme.surface)
                } else if let started {
                    Section {
                        TimelineView(.periodic(from: started, by: 1)) { context in
                            let left = max(0, 300 - Int(context.date.timeIntervalSince(started)))
                            HStack { ProgressView(); Text("Looking for the device… \(left / 60):\(String(format: "%02d", left % 60))").monospacedDigit().foregroundStyle(Theme.secondary) }
                        }
                        Text(entered).font(.callout.monospaced())
                    } footer: {
                        Text("Keep Deadbolt open on both devices until this finishes.")
                    }.listRowBackground(Theme.surface)
                } else {
                    Section {
                        TextField("five-word-pairing-code", text: $code).textInputAutocapitalization(.never).autocorrectionDisabled().font(.body.monospaced())
                    } footer: {
                        Text("On the new device, run deadbolt join (or choose Join in its app) and enter the code it shows.")
                    }.listRowBackground(Theme.surface)
                }
                if let error { Section { Text(error).foregroundStyle(.orange) }.listRowBackground(Theme.surface) }
            }
            .scrollContentBackground(.hidden).background(Theme.background)
            .navigationTitle("Add to \(store.vaultLabel(vault.id))").navigationBarTitleDisplayMode(.inline)
            .interactiveDismissDisabled(started != nil)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button(approved == nil ? "Cancel" : "Done") { task?.cancel(); dismiss() } }
                if approved == nil, started == nil {
                    ToolbarItem(placement: .confirmationAction) { Button("Approve", action: approve).disabled(!complete) }
                }
            }
            .onDisappear { task?.cancel() }
        }
    }

    private func approve() {
        guard task == nil, complete else { return }
        let code = entered
        error = nil
        started = .now
        task = Task {
            defer { started = nil; task = nil }
            do { approved = try await store.approve(code: code, into: vault) }
            catch let failure as DaemonError where failure.code == "cancelled" { }
            catch { if !Task.isCancelled { self.error = error.localizedDescription } }
        }
    }
}

enum VaultHint {
    static func problem(_ hint: String) -> String? {
        if hint.isEmpty { return nil }
        let hex = hint.utf8.allSatisfy { (48...57).contains($0) || (97...102).contains($0) }
        if hex && hint.utf8.count >= 8 { return nil }
        return VaultName.problem(hint)
    }
}

struct JoinVaultView: View {
    @EnvironmentObject var store: VaultStore
    @Environment(\.dismiss) private var dismiss
    @State private var vaultHint = ""

    private var hint: String { vaultHint.trimmingCharacters(in: .whitespaces) }

    var body: some View {
        Form {
            switch store.join?.state {
            case .joined(let vault)?:
                Section { Label("This iPhone joined \(vault.name).", systemImage: "checkmark.circle.fill").foregroundStyle(Theme.accent) }.listRowBackground(Theme.surface)
            case .waiting(let code, let expires)?:
                PairingCodeSection(code: code, vault: store.join?.vaultHint, expires: expires)
            case .starting?:
                Section { HStack { ProgressView(); Text("Getting a pairing code…").foregroundStyle(Theme.secondary) } }.listRowBackground(Theme.surface)
            case .failed(let message)?:
                retry(message)
            case .interrupted?:
                retry("Pairing stopped because Deadbolt was in the background too long. Get a new code and keep Deadbolt open until the other device approves it.")
            case nil:
                Section {
                    TextField("Vault name or ID (optional)", text: $vaultHint).textInputAutocapitalization(.never).autocorrectionDisabled()
                } footer: {
                    if let problem = VaultHint.problem(hint) { Text(problem).foregroundStyle(.orange) }
                    else { Text("The approving device picks the vault. Name it here to get the exact command to run there; leave it empty for that device’s default vault.") }
                }.listRowBackground(Theme.surface)
                Section {
                    Button("Get Pairing Code") { store.startJoin(vaultHint: hint.isEmpty ? nil : hint) }
                        .disabled(VaultHint.problem(hint) != nil).accessibilityIdentifier("join-start")
                }.listRowBackground(Theme.surface)
            }
        }
        .scrollContentBackground(.hidden).background(Theme.background)
        .navigationTitle("Join a Vault").navigationBarTitleDisplayMode(.inline)
        .interactiveDismissDisabled(store.join?.isLive == true)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) {
                if case .joined? = store.join?.state {
                    Button("Done") { store.clearJoin(); dismiss() }
                } else {
                    Button("Cancel") { store.cancelJoin(); dismiss() }
                }
            }
        }
        .onDisappear { if store.phase == .unlocked { store.join?.isLive == true ? store.cancelJoin() : store.clearJoin() } }
    }

    private func retry(_ message: String) -> some View {
        Section {
            Text(message).foregroundStyle(.orange)
            Button("Get a New Code") { let hint = store.join?.vaultHint; store.clearJoin(); store.startJoin(vaultHint: hint) }
        }.listRowBackground(Theme.surface)
    }
}
