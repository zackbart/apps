import SwiftUI

struct ItemDetailView: View {
    @EnvironmentObject var store: VaultStore
    @Environment(\.dismiss) private var dismiss
    let item: Item
    @State private var loaded: Item?
    @State private var revealed: Set<String> = []
    @State private var copied: String?
    @State private var error: String?
    @State private var editing = false
    @State private var deleting = false
    @State private var code: OneTimeCode?
    @State private var codeFetched = Date.distantPast

    private var current: Item { loaded ?? item }
    private var shownFields: [ItemField] { current.fields.filter { !$0.value.isEmpty && $0.kind != "otp" && $0.kind != "file" } }

    var body: some View {
        List {
            Section {
                VStack(alignment: .leading, spacing: 6) {
                    Text(current.label).font(.system(.title, design: .serif, weight: .medium))
                    HStack(spacing: 8) {
                        Label(ItemKinds.name(current.kind), systemImage: ItemKinds.symbol(current.kind))
                        if store.vaults.count > 1 { Text("·"); Label(store.vaultLabel(current.vault), systemImage: "tray") }
                    }.font(.caption).foregroundStyle(Theme.secondary)
                    if !current.tags.isEmpty {
                        Text(current.tags.map { "#\($0)" }.joined(separator: "  ")).font(.caption).foregroundStyle(Theme.accent)
                    }
                }.padding(.vertical, 8)
            }.listRowBackground(Theme.background)

            Section {
                ForEach(shownFields, id: \.name) { field in fieldRow(field) }
            }.listRowBackground(Theme.surface)

            if current.hasCode {
                Section("One-time code") {
                    TimelineView(.periodic(from: .now, by: 1)) { context in
                        HStack {
                            VStack(alignment: .leading, spacing: 6) {
                                Text(code?.code ?? "••• •••").font(.system(.title, design: .monospaced, weight: .semibold)).foregroundStyle(Theme.accent)
                                if let code {
                                    let remaining = max(0, Int(code.remainingMs / 1000) - Int(context.date.timeIntervalSince(codeFetched)))
                                    Text("Refreshes in \(remaining)s").font(.caption).foregroundStyle(Theme.secondary)
                                        .task(id: remaining == 0) { if remaining == 0 { await refreshCode() } }
                                }
                            }
                            Spacer()
                            Button { if let code { copy(code.code, "Code") } } label: { Image(systemName: "doc.on.doc").frame(minWidth: 44, minHeight: 44) }
                                .accessibilityLabel("Copy one-time code")
                        }
                    }
                }.listRowBackground(Theme.surface)
            }
            if let copied { Section { Label("\(copied) copied", systemImage: "checkmark").foregroundStyle(Theme.accent) }.listRowBackground(Theme.background) }
            Section { Button("Delete", role: .destructive) { deleting = true } }.listRowBackground(Theme.surface)
        }
        .buttonStyle(.borderless)
        .scrollContentBackground(.hidden).background(Theme.background)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            Button {
                Task { do { try await store.setFavorite(current, !current.favorite); await load() } catch { self.error = error.localizedDescription } }
            } label: { Image(systemName: current.favorite ? "star.fill" : "star") }.accessibilityLabel(current.favorite ? "Unstar" : "Star")
            Button("Edit") { editing = true }.disabled(loaded == nil || current.kind == "passkey")
        }
        .task { await load(); await refreshCode() }
        .onChange(of: store.items) { _, items in
            if items.contains(where: { $0.key == item.key }) { Task { await load() } } else { dismiss() }
        }
        .sheet(isPresented: $editing, onDismiss: { Task { await load() } }) { ItemEditor(item: current, vault: current.vault) }
        .confirmationDialog("Delete \(current.label)?", isPresented: $deleting, titleVisibility: .visible) {
            Button("Delete", role: .destructive) {
                Task { do { try await store.delete(current) } catch { self.error = error.localizedDescription } }
            }
        } message: { Text("It moves to Recently Deleted on every synced device.") }
        .alert("Deadbolt", isPresented: Binding(get: { error != nil }, set: { if !$0 { error = nil } })) { Button("OK") { error = nil } } message: { Text(error ?? "") }
    }

    @ViewBuilder
    private func fieldRow(_ field: ItemField) -> some View {
        let secret = field.isSecret
        let shown = !secret || revealed.contains(field.name)
        VStack(alignment: .leading, spacing: 6) {
            Text(FieldNames.title(field.name)).font(.caption).foregroundStyle(Theme.secondary)
            HStack(alignment: .firstTextBaseline) {
                Text(shown ? field.value : "••••••••••••")
                    .font(secret ? .body.monospaced() : .body).privacySensitive(secret)
                    .textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
                Spacer()
                if secret {
                    Button { if shown { revealed.remove(field.name) } else { revealed.insert(field.name) } } label: {
                        Image(systemName: shown ? "eye.slash" : "eye").frame(minWidth: 36, minHeight: 36)
                    }.accessibilityLabel(shown ? "Hide \(field.name)" : "Show \(field.name)")
                }
                Button { copy(field.value, FieldNames.title(field.name)) } label: { Image(systemName: "doc.on.doc").frame(minWidth: 36, minHeight: 36) }
                    .accessibilityLabel("Copy \(field.name)")
            }
        }.padding(.vertical, 4)
    }

    private func load() async {
        do { loaded = try await store.item(item) } catch { self.error = error.localizedDescription }
    }

    private func refreshCode() async {
        guard current.hasCode || item.kind == "login" else { return }
        if let fresh = try? await store.code(for: item) { code = fresh; codeFetched = .now }
    }

    private func copy(_ value: String, _ label: String) {
        VaultStore.copy(value)
        copied = label
    }
}
