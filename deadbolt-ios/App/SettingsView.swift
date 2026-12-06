import SwiftUI
import UniformTypeIdentifiers

struct SettingsView: View {
    @EnvironmentObject var store: VaultStore
    @Environment(\.dismiss) private var dismiss
    @State private var quickUnlock = QuickUnlock.isEnabled
    @State private var askingPassphrase = false
    @State private var passphrase = ""
    @State private var importing = false
    @State private var managingVaults = false
    @State private var error: String?

    var body: some View {
        NavigationStack {
            List {
                Section("Unlock") {
                    Toggle("Unlock with \(QuickUnlock.biometryName)", isOn: Binding(get: { quickUnlock }, set: { enabled in
                        if enabled { askingPassphrase = true } else if QuickUnlock.disable() { quickUnlock = false } else { error = "Deadbolt couldn’t turn off \(QuickUnlock.biometryName). Try again." }
                    }))
                    Text("Locks when you leave the app and after 5 minutes without use. \(QuickUnlock.biometryName) keeps your passphrase in this iPhone’s Keychain and resets if your enrolled \(QuickUnlock.biometryName) changes.")
                        .font(.footnote).foregroundStyle(Theme.secondary)
                }.listRowBackground(Theme.surface)
                AutoFillSettingsSection()
                Section {
                    Button { Task { await store.sync() } } label: {
                        HStack { Label("Sync Now", systemImage: "arrow.triangle.2.circlepath"); Spacer(); if store.syncing { ProgressView() } }
                    }.disabled(store.syncing)
                    if let lastSync = store.lastSync { Text(lastSync).font(.footnote).foregroundStyle(Theme.secondary) }
                    Button { managingVaults = true } label: { Label("Manage Vaults", systemImage: "tray.2") }
                } header: { Text("Sync") } footer: {
                    Text("Devices sync directly while Deadbolt is open and unlocked on both. Keep a desktop running Deadbolt to sync in the background.")
                }.listRowBackground(Theme.surface)
                Section("Your data") {
                    Button { importing = true } label: { Label("Import Passwords", systemImage: "square.and.arrow.down") }.disabled(store.vaults.isEmpty)
                    Text("Apple Passwords and generic CSV, Bitwarden JSON, and 1Password CSV exports.").font(.footnote).foregroundStyle(Theme.secondary)
                }.listRowBackground(Theme.surface)
                Section("About") {
                    LabeledContent("Engine", value: "Deadbolt \(EngineInfo.revision)")
                    LabeledContent("Protocol", value: "\(Daemon.protocolVersion)")
                    LabeledContent("App", value: Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "")
                }.listRowBackground(Theme.surface)
            }
            .scrollContentBackground(.hidden).background(Theme.background)
            .navigationTitle("Settings").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
            .sheet(isPresented: $importing) { ImportView() }
            .sheet(isPresented: $managingVaults) { NavigationStack { VaultsView() } }
            .alert("Turn on \(QuickUnlock.biometryName)", isPresented: $askingPassphrase) {
                SecureField("Passphrase", text: $passphrase)
                Button("Turn On") {
                    let entered = passphrase
                    passphrase = ""
                    Task {
                        do { try await store.enableQuickUnlock(passphrase: entered); quickUnlock = true }
                        catch { self.error = error.localizedDescription }
                    }
                }
                Button("Cancel", role: .cancel) { passphrase = "" }
            } message: { Text("Enter your passphrase to confirm.") }
            .alert("Deadbolt", isPresented: Binding(get: { error != nil }, set: { if !$0 { error = nil } })) { Button("OK") { error = nil } } message: { Text(error ?? "") }
        }
    }
}

enum EngineInfo {
    static var revision: String { Bundle.main.object(forInfoDictionaryKey: "DeadboltEngineRevision") as? String ?? "unknown" }
}

struct ImportView: View {
    @EnvironmentObject var store: VaultStore
    @Environment(\.dismiss) private var dismiss
    @State private var picking = false
    @State private var text: String?
    @State private var fileName = ""
    @State private var vault = ""
    @State private var preview: ImportPreview?
    @State private var result: ImportPreview?
    @State private var working = false
    @State private var error: String?

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Picker("Into", selection: $vault) { ForEach(store.vaults) { Text(store.vaultLabel($0.id)).tag($0.id) } }
                    Button(text == nil ? "Choose Export File…" : fileName) { picking = true }
                } footer: {
                    Text("Nothing is written until you confirm. Delete the export file afterwards; it isn’t encrypted.")
                }.listRowBackground(Theme.surface)
                if let preview, result == nil {
                    Section("Preview") {
                        LabeledContent("Format", value: preview.source)
                        LabeledContent("New items", value: "\(preview.newCount)")
                        if preview.updatedCount > 0 { LabeledContent("Updated", value: "\(preview.updatedCount)") }
                        LabeledContent("Already in vault", value: "\(preview.duplicates)")
                        ForEach(preview.notes, id: \.self) { Text($0).font(.footnote).foregroundStyle(Theme.secondary) }
                    }.listRowBackground(Theme.surface)
                }
                if let result {
                    Section { Label("Imported \(result.newCount) items into \(store.vaultLabel(vault)).", systemImage: "checkmark.circle.fill").foregroundStyle(Theme.accent) }.listRowBackground(Theme.surface)
                }
                if working { Section { ProgressView() }.listRowBackground(Theme.surface) }
                if let error { Section { Text(error).foregroundStyle(.orange) }.listRowBackground(Theme.surface) }
            }
            .scrollContentBackground(.hidden).background(Theme.background)
            .navigationTitle("Import").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button(result == nil ? "Cancel" : "Done") { text = nil; dismiss() } }
                if result == nil {
                    ToolbarItem(placement: .confirmationAction) {
                        Button("Import") { run { result = try await store.applyImport($0, vault: vault); text = nil } }
                            .disabled(working || preview == nil || preview?.newCount == 0 && preview?.updatedCount == 0)
                    }
                }
            }
            .onAppear { if vault.isEmpty { vault = store.vaultFilter ?? store.defaultVault?.id ?? "" } }
            .onChange(of: vault) { _, _ in if text != nil { run { preview = try await store.previewImport($0, vault: vault) } } }
            .fileImporter(isPresented: $picking, allowedContentTypes: [.commaSeparatedText, .json, .data]) { picked in
                guard let url = try? picked.get() else { return }
                working = true
                error = nil
                Task {
                    defer { working = false }
                    do {
                        text = try await Task.detached(priority: .userInitiated) { try ImportFile.read(url) }.value
                        fileName = url.lastPathComponent
                        preview = nil
                        run { preview = try await store.previewImport($0, vault: vault) }
                    } catch {
                        self.error = error.localizedDescription
                    }
                }
            }
        }
    }

    private func run(_ action: @escaping (String) async throws -> Void) {
        guard let text else { return }
        working = true
        error = nil
        Task {
            defer { working = false }
            do { try await action(text) } catch { self.error = error.localizedDescription }
        }
    }
}

enum ImportFile {
    static let limit = 32 << 20

    static func read(_ url: URL) throws -> String {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        let size = try url.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
        guard size <= limit else { throw DaemonError.failed("That export is larger than 32 MB. Split it or import it on a desktop.") }
        let data = try Data(contentsOf: url, options: .mappedIfSafe)
        guard data.count <= limit else { throw DaemonError.failed("That export is larger than 32 MB. Split it or import it on a desktop.") }
        guard let decoded = String(data: data, encoding: .utf8) else {
            throw DaemonError.failed("Choose a CSV or JSON export. 1Password .1pux files need the desktop app for now.")
        }
        return decoded
    }
}
