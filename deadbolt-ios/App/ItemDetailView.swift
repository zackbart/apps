import SwiftUI

struct ItemDetailView: View {
    @EnvironmentObject var store: VaultStore
    @Environment(\.dynamicTypeSize) private var typeSize
    let item: Item
    let edit: (Item) -> Void
    @State private var loaded: Item?
    @State private var revealed: Set<String> = []
    @State private var copied: String?
    @State private var error: String?
    @State private var deleting = false
    @State private var code: OneTimeCode?
    @State private var codeExpires = Date.distantPast
    @State private var codeProblem: String?
    @State private var unavailable = false

    private var current: Item { loaded ?? item }
    private var shownFields: [ItemField] { current.fields.filter { !$0.value.isEmpty && $0.kind != "otp" && $0.kind != "file" } }

    var body: some View {
        if unavailable {
            ContentUnavailableView("Item unavailable", systemImage: "questionmark.square.dashed", description: Text("It was deleted or moved on another device."))
                .background(Theme.background)
        } else {
            content
        }
    }

    private var content: some View {
        List {
            Section {
                VStack(alignment: .leading, spacing: 6) {
                    Text(current.label).font(.system(.title, design: .serif, weight: .medium))
                    ViewThatFits(in: .horizontal) {
                        HStack(spacing: 8) {
                            kindLabel
                            if store.vaults.count > 1 { Text("·"); vaultLabel }
                        }
                        VStack(alignment: .leading, spacing: 4) {
                            kindLabel
                            if store.vaults.count > 1 { vaultLabel }
                        }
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
                        let live = code != nil && context.date < codeExpires
                        HStack {
                            VStack(alignment: .leading, spacing: 6) {
                                Text(live ? code?.code ?? "" : "••• •••").font(.system(.title, design: .monospaced, weight: .semibold)).foregroundStyle(Theme.accent)
                                if let codeProblem {
                                    Text(codeProblem).font(.caption).foregroundStyle(.orange)
                                } else if live {
                                    Text("Refreshes in \(Int(codeExpires.timeIntervalSince(context.date).rounded(.up)))s").font(.caption).foregroundStyle(Theme.secondary)
                                }
                            }
                            Spacer()
                            Button { if live, let code { copy(code.code, "Code") } } label: { Image(systemName: "doc.on.doc").frame(minWidth: 44, minHeight: 44) }
                                .accessibilityLabel("Copy one-time code").disabled(!live)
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
            Button("Edit") { edit(current) }.disabled(loaded == nil || current.kind == "passkey")
        }
        .task { await load() }
        .task(id: current.hasCode) { if current.hasCode { await runCodes() } }
        .onChange(of: store.revisions[item.vault]) { _, _ in Task { await load() } }
        .confirmationDialog("Delete \(current.label)?", isPresented: $deleting, titleVisibility: .visible) {
            Button("Delete", role: .destructive) {
                Task { do { try await store.delete(current) } catch { self.error = error.localizedDescription } }
            }
        } message: { Text("It moves to Recently Deleted on every synced device.") }
        .alert("Deadbolt", isPresented: Binding(get: { error != nil }, set: { if !$0 { error = nil } })) { Button("OK") { error = nil } } message: { Text(error ?? "") }
    }

    private var kindLabel: some View { meta(ItemKinds.name(current.kind), ItemKinds.symbol(current.kind)) }
    private var vaultLabel: some View { meta(store.vaultLabel(current.vault), "tray") }

    private func meta(_ text: String, _ symbol: String) -> some View {
        HStack(spacing: 5) { Image(systemName: symbol).accessibilityHidden(true); Text(text).lineLimit(1) }.fixedSize()
    }

    @ViewBuilder
    private func fieldRow(_ field: ItemField) -> some View {
        let secret = field.isSecret
        let shown = !secret || revealed.contains(field.name)
        let value = Group {
            if secret {
                Text(shown ? field.value : "••••••••••••").font(.body.monospaced()).privacySensitive()
            } else {
                Text(field.value).textSelection(.enabled)
            }
        }.fixedSize(horizontal: false, vertical: true)
        let actions = HStack(spacing: 4) {
            if secret {
                Button { if shown { revealed.remove(field.name) } else { revealed.insert(field.name) } } label: {
                    Image(systemName: shown ? "eye.slash" : "eye").frame(minWidth: 44, minHeight: 44)
                }.accessibilityLabel(shown ? "Hide \(field.name)" : "Show \(field.name)")
            }
            Button { copy(field.value, FieldNames.title(field.name)) } label: { Image(systemName: "doc.on.doc").frame(minWidth: 44, minHeight: 44) }
                .accessibilityLabel("Copy \(field.name)")
        }
        VStack(alignment: .leading, spacing: 4) {
            Text(FieldNames.title(field.name)).font(.caption).foregroundStyle(Theme.secondary)
            if typeSize.isAccessibilitySize {
                value
                actions
            } else {
                HStack(alignment: .center) {
                    value
                    Spacer(minLength: 8)
                    actions
                }
            }
        }.padding(.vertical, 2)
    }

    private func load() async {
        do {
            loaded = try await store.item(item)
            unavailable = false
        } catch let failure as DaemonError where failure.code == "not-found" {
            unavailable = true
        } catch let failure as DaemonError where failure.code == "cancelled" {
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func runCodes() async {
        var failures = 0
        while !Task.isCancelled {
            do {
                let fresh = try await store.code(for: item)
                code = fresh
                codeExpires = Date().addingTimeInterval(Double(max(fresh.remainingMs, 1)) / 1000)
                codeProblem = nil
                failures = 0
                try await Task.sleep(for: .milliseconds(Int(min(max(fresh.remainingMs, 250), 120_000)) + 50))
            } catch {
                if Task.isCancelled { return }
                failures += 1
                if Date() >= codeExpires { code = nil }
                if failures >= 5 {
                    codeProblem = "Deadbolt couldn’t refresh this code."
                    return
                }
                try? await Task.sleep(for: .seconds(1 << failures))
            }
        }
    }

    private func copy(_ value: String, _ label: String) {
        guard store.phase == .unlocked else { return }
        VaultStore.copy(value)
        copied = label
    }
}
