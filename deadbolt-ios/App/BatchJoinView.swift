import SwiftUI

struct BatchJoinView: View {
    @EnvironmentObject var store: VaultStore
    @Environment(\.dismiss) private var dismiss
    @AppStorage("batchJoin.lastList") private var lastList = Data()
    @State private var pasted: [PastedVault] = []
    @State private var selected: Set<String> = []
    @State private var typed = ""
    @State private var confirmingPersonal: PastedVault?
    @State private var pasteProblem: String?
    @State private var typedList = ""

    var body: some View {
        Group {
            if let batch = store.batch { progress(batch) } else { picker }
        }
        .scrollContentBackground(.hidden).background(Theme.background)
        .navigationTitle(store.batch.map { $0.entries.count == 1 ? "Joining 1 Vault" : "Joining \($0.entries.count) Vaults" } ?? "Join Several Vaults").navigationBarTitleDisplayMode(.inline)
        .interactiveDismissDisabled(store.pairingActive)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) {
                Button(store.batch?.finished == true ? "Done" : "Cancel") { store.cancelBatch(); dismiss() }
            }
            if store.batch == nil {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Next") { store.startBatch(pasted.filter { selected.contains($0.id) }, among: pasted) }.disabled(selected.isEmpty)
                }
            }
        }
        .onAppear { if pasted.isEmpty { pasted = (try? JSONDecoder().decode([PastedVault].self, from: lastList)) ?? [] } }
        .onDisappear { if store.phase == .unlocked { store.cancelBatch() } }
        .confirmationDialog("Add personal to this iPhone?", isPresented: Binding(get: { confirmingPersonal != nil }, set: { if !$0 { confirmingPersonal = nil } }), titleVisibility: .visible) {
            Button("Add personal") { if let vault = confirmingPersonal { selected.insert(vault.id) } }
        } message: { Text("This iPhone will be able to read everything in personal.") }
    }

    private func load(_ text: String) {
        let found = PastedVault.parse(text)
        guard !found.isEmpty else { pasteProblem = "That doesn’t look like deadbolt vault ls output."; return }
        pasteProblem = nil
        pasted = found
        selected = selected.filter { id in found.contains { $0.id == id } }
        lastList = (try? JSONEncoder().encode(found)) ?? Data()
    }

    private func onPhone(_ vault: PastedVault) -> Bool {
        store.vaults.contains { local in vault.idPrefix.map { local.id.hasPrefix($0) } ?? (local.name == vault.name) }
    }

    private var picker: some View {
        Form {
            Section {
                PasteButton(payloadType: String.self) { strings in
                    let text = strings.joined(separator: "\n")
                    Task { @MainActor in load(text) }
                }
                TextField("Or paste the list here", text: $typedList, axis: .vertical)
                    .lineLimit(2...6).font(.callout.monospaced()).textInputAutocapitalization(.never).autocorrectionDisabled()
                    .accessibilityIdentifier("vault-list")
                    .onChange(of: typedList) { _, text in if !text.isEmpty { load(text) } }
                if let pasteProblem { Text(pasteProblem).foregroundStyle(.orange) }
            } header: { Text("Vaults on your computer") } footer: {
                Text("Run deadbolt vault ls on a computer that has the vaults, copy what it prints, then paste it here.")
            }.listRowBackground(Theme.surface)
            if !pasted.isEmpty {
                Section {
                    ForEach(pasted) { vault in row(vault) }
                    Button("Select All Except personal") {
                        selected = Set(pasted.filter { $0.name != "personal" && !onPhone($0) }.map(\.id))
                    }
                }.listRowBackground(Theme.surface)
            }
            Section {
                HStack {
                    TextField("Vault name", text: $typed).textInputAutocapitalization(.never).autocorrectionDisabled()
                    Button("Add") {
                        let vault = PastedVault(name: typed, idPrefix: nil)
                        if !pasted.contains(where: { $0.id == vault.id }) { pasted.append(vault) }
                        typed = ""
                    }.disabled(VaultName.problem(typed) != nil)
                }
            } header: { Text("Add a vault by name") }.listRowBackground(Theme.surface)
        }
    }

    private func row(_ vault: PastedVault) -> some View {
        let already = onPhone(vault)
        let isOn = selected.contains(vault.id)
        return Button {
            if isOn { selected.remove(vault.id) }
            else if vault.name == "personal" { confirmingPersonal = vault }
            else { selected.insert(vault.id) }
        } label: {
            HStack {
                Image(systemName: already ? "checkmark.circle" : isOn ? "checkmark.square.fill" : "square")
                    .foregroundStyle(already ? Theme.secondary : Theme.accent)
                VStack(alignment: .leading, spacing: 2) {
                    Text(vault.name).foregroundStyle(already ? Theme.secondary : Theme.ink)
                    if already { Text("Already on this iPhone").font(.caption).foregroundStyle(Theme.secondary) }
                }
                Spacer()
                if let id = vault.idPrefix { Text(id).font(.caption.monospaced()).foregroundStyle(Theme.secondary) }
            }
        }
        .disabled(already)
        .accessibilityAddTraits(isOn ? .isSelected : [])
    }

    private func progress(_ batch: BatchJoin) -> some View {
        Form {
            if !batch.finished, batch.halted == nil {
                Section {
                    Text(batch.command).font(.callout.monospaced()).accessibilityIdentifier("batch-command")
                    BatchCopyButton(command: batch.command)
                    if batch.renewals > 0 { Text("The first code expired, so Deadbolt made new ones. Copy the command again.").font(.footnote).foregroundStyle(.orange) }
                } header: { Text("Run this on your computer") } footer: {
                    Text("Keep Deadbolt open on this iPhone until every vault has joined. Pairing stops if it stays in the background.")
                }.listRowBackground(Theme.surface)
            }
            Section {
                ForEach(batch.entries) { entry in
                    HStack(spacing: 10) {
                        status(entry.state)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(entry.vault.name)
                            detail(entry.state).font(.caption).foregroundStyle(Theme.secondary)
                        }
                        Spacer()
                        if let id = entry.vault.idPrefix { Text(id).font(.caption.monospaced()).foregroundStyle(Theme.secondary) }
                    }
                }
            } footer: {
                if let device = store.device { Text("This iPhone · \(device.id.prefix(8))").font(.footnote.monospaced()) }
            }.listRowBackground(Theme.surface)
            if let halted = batch.halted {
                Section {
                    Text(halted).foregroundStyle(.orange)
                    let left = batch.remaining.count
                    if left > 0 { Button("New Codes for the Remaining \(left)") { store.renewBatch() } }
                }.listRowBackground(Theme.surface)
            }
        }
    }

    @ViewBuilder
    private func status(_ state: BatchJoin.Entry.State) -> some View {
        switch state {
        case .queued: Image(systemName: "circle").foregroundStyle(Theme.secondary)
        case .listening: ProgressView()
        case .joined: Image(systemName: "checkmark.circle.fill").foregroundStyle(Theme.accent)
        case .failed: Image(systemName: "exclamationmark.circle").foregroundStyle(.orange)
        }
    }

    @ViewBuilder
    private func detail(_ state: BatchJoin.Entry.State) -> some View {
        switch state {
        case .queued: Text("Next in line")
        case .listening(let expires):
            TimelineView(.periodic(from: .now, by: 1)) { context in
                let left = max(0, Int(expires.timeIntervalSince(context.date).rounded(.up)))
                Text("Waiting for approval · \(left / 60):\(String(format: "%02d", left % 60)) left").monospacedDigit()
            }
        case .joined(let vault): Text("Joined \(vault.name)")
        case .failed(let reason): Text(reason)
        }
    }
}

private struct BatchCopyButton: View {
    let command: String
    @State private var copied: String?

    var body: some View {
        Button {
            VaultStore.copy(command, universal: true, expiresIn: 600)
            copied = command
        } label: {
            Label(copied == command ? "Copied" : "Copy Command", systemImage: copied == command ? "checkmark" : "doc.on.doc")
        }.buttonStyle(.borderless)
    }
}
