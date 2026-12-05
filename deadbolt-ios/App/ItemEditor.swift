import SwiftUI

enum ItemSchema {
    struct Field: Hashable { let name: String; let kind: String }

    static let creatable = ["login", "note", "card", "identity", "wifi", "api", "server", "database", "bank", "ssh", "license", "membership", "crypto", "passport", "driver-license", "id-document"]

    private static let table: [String: [(String, String)]] = [
        "login": [("username", "text"), ("password", "secret"), ("url", "url"), ("otp", "otp"), ("notes", "note")],
        "note": [("notes", "secret-note")],
        "card": [("cardholder", "text"), ("number", "secret"), ("expiry", "month"), ("cvv", "secret"), ("pin", "secret"), ("brand", "text"), ("notes", "note")],
        "identity": [("given-name", "text"), ("family-name", "text"), ("email", "email"), ("phone", "text"), ("organization", "text"), ("address-line1", "text"), ("address-line2", "text"), ("city", "text"), ("region", "text"), ("postal-code", "text"), ("country", "text"), ("birthday", "date"), ("notes", "note")],
        "wifi": [("ssid", "text"), ("password", "secret"), ("security", "text"), ("notes", "note")],
        "api": [("credential", "secret"), ("username", "text"), ("type", "text"), ("host", "text"), ("url", "url"), ("expires", "date"), ("notes", "note")],
        "server": [("url", "url"), ("username", "text"), ("password", "secret"), ("admin-console", "url"), ("notes", "note")],
        "database": [("type", "text"), ("host", "text"), ("port", "text"), ("database", "text"), ("username", "text"), ("password", "secret"), ("connection-string", "secret"), ("notes", "note")],
        "bank": [("bank", "text"), ("account-holder", "text"), ("account-number", "secret"), ("routing-number", "text"), ("iban", "secret"), ("swift", "text"), ("pin", "secret"), ("notes", "note")],
        "ssh": [("private-key", "secret-note"), ("public-key", "text"), ("passphrase", "secret"), ("comment", "text"), ("notes", "note")],
        "license": [("product", "text"), ("license-key", "secret-note"), ("version", "text"), ("licensed-to", "text"), ("email", "email"), ("order-number", "text"), ("purchased", "date"), ("expires", "date"), ("notes", "note")],
        "membership": [("organization", "text"), ("member-name", "text"), ("member-id", "secret"), ("pin", "secret"), ("phone", "text"), ("url", "url"), ("member-since", "month"), ("expires", "month"), ("notes", "note")],
        "crypto": [("recovery-phrase", "secret-note"), ("password", "secret"), ("address", "text"), ("network", "text"), ("notes", "note")],
        "passport": [("full-name", "text"), ("number", "secret"), ("type", "text"), ("issuing-country", "text"), ("nationality", "text"), ("birthday", "date"), ("issued", "date"), ("expires", "date"), ("notes", "note")],
        "driver-license": [("full-name", "text"), ("number", "secret"), ("class", "text"), ("state", "text"), ("country", "text"), ("birthday", "date"), ("expires", "month"), ("notes", "note")],
        "id-document": [("full-name", "text"), ("type", "text"), ("number", "secret"), ("country", "text"), ("issued", "date"), ("expires", "date"), ("notes", "note")],
    ]

    static func fields(_ kind: String) -> [Field] { (table[kind] ?? [("notes", "note")]).map { Field(name: $0.0, kind: $0.1) } }

    static func placeholder(_ field: Field) -> String {
        switch field.kind {
        case "url": "https://example.com"
        case "otp": "otpauth:// link or secret"
        case "month": "YYYY-MM"
        case "date": "YYYY-MM-DD"
        default: FieldNames.title(field.name)
        }
    }
}

struct ItemEditor: View {
    @EnvironmentObject var store: VaultStore
    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var typeSize
    let item: Item?
    @State private var vault: String
    @State private var kind: String
    @State private var name: String
    @State private var values: [String: String]
    @State private var revealed: Set<String> = []
    @State private var working = false
    @State private var error: String?
    @State private var full: Item?

    init(item: Item?, vault: String) {
        self.item = item
        _vault = State(initialValue: vault)
        _kind = State(initialValue: item?.kind ?? "login")
        _name = State(initialValue: item?.label ?? "")
        _values = State(initialValue: Dictionary((item?.fields ?? []).map { ($0.name, $0.value) }, uniquingKeysWith: { first, _ in first }))
    }

    private var schema: [ItemSchema.Field] {
        var fields = ItemSchema.fields(kind)
        for extra in item?.fields ?? [] where !fields.contains(where: { $0.name == extra.name }) && extra.kind != "file" {
            fields.append(ItemSchema.Field(name: extra.name, kind: extra.kind))
        }
        return fields
    }

    private var original: [String: String] { Dictionary(((full ?? item)?.fields ?? []).map { ($0.name, $0.value) }, uniquingKeysWith: { first, _ in first }) }
    private var ready: Bool { item == nil || full != nil }

    var body: some View {
        NavigationStack {
            Form {
                if item == nil {
                    Section {
                        Picker("Type", selection: $kind) {
                            ForEach(ItemSchema.creatable, id: \.self) { Label(ItemKinds.name($0), systemImage: ItemKinds.symbol($0)).tag($0) }
                        }
                        if store.vaults.count > 1 {
                            Picker("Vault", selection: $vault) { ForEach(store.vaults) { Text(store.vaultLabel($0.id)).tag($0.id) } }
                        }
                    }.listRowBackground(Theme.surface)
                }
                Section {
                    TextField("Name", text: $name).accessibilityIdentifier("item-name")
                }.listRowBackground(Theme.surface)
                Section {
                    ForEach(schema, id: \.self) { field in input(field) }
                }.listRowBackground(Theme.surface)
                if let error { Section { Text(error).foregroundStyle(.orange) }.listRowBackground(Theme.surface) }
            }
            .disabled(working)
            .scrollContentBackground(.hidden).background(Theme.background)
            .navigationTitle(item == nil ? "New \(ItemKinds.name(kind))" : "Edit").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button(working ? "Saving…" : "Save", action: save).disabled(working || !ready || vault.isEmpty) }
            }
            .task { await loadSecrets() }
        }
    }

    private func loadSecrets() async {
        guard let item, full == nil else { return }
        do {
            let loaded = try await store.item(item, seed: true)
            for field in loaded.fields where (values[field.name] ?? "") == item.value(field.name) {
                values[field.name] = field.value
            }
            full = loaded
        } catch {
            self.error = error.localizedDescription
        }
    }

    @ViewBuilder
    private func input(_ field: ItemSchema.Field) -> some View {
        let binding = Binding(get: { values[field.name] ?? "" }, set: { values[field.name] = $0 })
        let secret = field.kind.hasPrefix("secret") || field.kind == "otp"
        VStack(alignment: .leading, spacing: 4) {
            Text(FieldNames.title(field.name)).font(.caption).foregroundStyle(Theme.secondary)
            let row = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 8)) : AnyLayout(HStackLayout())
            row {
                Group {
                    if field.kind.hasSuffix("note") {
                        TextField(ItemSchema.placeholder(field), text: binding, axis: .vertical).lineLimit(3...8)
                    } else if secret && !revealed.contains(field.name) {
                        SecureField(ItemSchema.placeholder(field), text: binding)
                    } else {
                        TextField(ItemSchema.placeholder(field), text: binding)
                    }
                }
                .textInputAutocapitalization(field.kind == "text" && !field.name.contains("user") ? .sentences : .never)
                .autocorrectionDisabled(field.kind != "note")
                .keyboardType(field.kind == "url" ? .URL : field.kind == "email" ? .emailAddress : .default)
                .privacySensitive(secret)
                .accessibilityIdentifier("field-\(field.name)")
                HStack(spacing: 4) {
                    if secret && !field.kind.hasSuffix("note") {
                        Button { if revealed.contains(field.name) { revealed.remove(field.name) } else { revealed.insert(field.name) } } label: {
                            Image(systemName: revealed.contains(field.name) ? "eye.slash" : "eye").frame(minWidth: 44, minHeight: 44)
                        }.buttonStyle(.borderless).accessibilityLabel(revealed.contains(field.name) ? "Hide \(field.name)" : "Show \(field.name)")
                    }
                    if field.name == "password" {
                        Button {
                            Task { if let generated = try? await store.generatePassword() { values["password"] = generated; revealed.insert("password") } }
                        } label: { Image(systemName: "wand.and.stars").frame(minWidth: 44, minHeight: 44) }.buttonStyle(.borderless).accessibilityLabel("Generate password")
                    }
                }
            }
        }
    }

    private func save() {
        working = true
        error = nil
        let trimmedName = name.trimmingCharacters(in: .whitespacesAndNewlines)
        let raw = values
        let current = values.mapValues { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
        let original = original
        Task {
            defer { working = false }
            do {
                if let item {
                    let changed = current.filter { !$0.value.isEmpty && original[$0.key] != raw[$0.key] }.map { ($0.key, $0.value) }
                    let cleared = original.filter { !$0.value.isEmpty && (current[$0.key] ?? "").isEmpty }.map(\.key)
                    try await store.update(item, name: trimmedName == item.label ? nil : trimmedName, fields: changed, unset: cleared)
                } else {
                    let fields = schema.compactMap { field in current[field.name].flatMap { $0.isEmpty ? nil : (field.name, $0) } }
                    try await store.create(kind: kind, name: trimmedName, fields: fields, vault: vault)
                }
                dismiss()
            } catch let failure as DaemonError where failure.code == "not-found" {
                self.error = "This item was deleted or moved on another device, so Deadbolt couldn’t save it. Your edits are still here."
            } catch {
                self.error = error.localizedDescription
            }
        }
    }
}
