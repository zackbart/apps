import Foundation

struct VaultInfo: Decodable, Identifiable, Hashable, Sendable {
    let id: String
    let name: String
    let `default`: Bool
    let members: Int
    let member: Bool
    let error: String?
}

struct DeviceInfo: Decodable, Identifiable, Hashable, Sendable {
    let id: String
    let name: String?
    let this: Bool
    let connected: Bool
    let lastSeen: Date?

    var displayName: String { name?.isEmpty == false ? name! : "Device \(id.prefix(8))" }

    enum CodingKeys: String, CodingKey { case id, name, this, connected, lastSeen = "last_seen" }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        id = try container.decode(String.self, forKey: .id)
        name = try container.decodeIfPresent(String.self, forKey: .name)
        this = try container.decode(Bool.self, forKey: .this)
        connected = try container.decode(Bool.self, forKey: .connected)
        lastSeen = try container.decodeIfPresent(UInt64.self, forKey: .lastSeen).map { Date(timeIntervalSince1970: TimeInterval($0)) }
    }
}

struct DaemonStatus: Decodable, Sendable {
    let initialized: Bool
    let unlocked: Bool
    let device: DeviceInfo?
    let vaults: [VaultInfo]
    let peers: Int
    let peersOnline: Int
    let v1Store: Bool

    enum CodingKeys: String, CodingKey { case initialized, unlocked, device, vaults, peers, peersOnline = "peers_online", v1Store = "v1_store" }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        initialized = try container.decode(Bool.self, forKey: .initialized)
        unlocked = try container.decode(Bool.self, forKey: .unlocked)
        device = try container.decodeIfPresent(DeviceInfo.self, forKey: .device)
        vaults = try container.decodeIfPresent([VaultInfo].self, forKey: .vaults) ?? []
        peers = try container.decodeIfPresent(Int.self, forKey: .peers) ?? 0
        peersOnline = try container.decodeIfPresent(Int.self, forKey: .peersOnline) ?? 0
        v1Store = try container.decodeIfPresent(Bool.self, forKey: .v1Store) ?? false
    }
}

struct ItemField: Decodable, Hashable, Sendable {
    let name: String
    let kind: String
    let value: String

    var isSecret: Bool { kind == "secret" || kind == "otp" }
}

struct Item: Decodable, Identifiable, Hashable, Sendable {
    let id: String
    let short: String
    let kind: String
    let label: String
    let detail: String?
    let fields: [ItemField]
    let favorite: Bool
    let tags: [String]
    var vault: String = ""

    enum CodingKeys: String, CodingKey { case id, short, kind, label, detail, fields, favorite, tags }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        id = try container.decode(String.self, forKey: .id)
        short = try container.decodeIfPresent(String.self, forKey: .short) ?? String(id.prefix(8))
        kind = try container.decode(String.self, forKey: .kind)
        label = try container.decode(String.self, forKey: .label)
        detail = try container.decodeIfPresent(String.self, forKey: .detail)
        fields = try container.decodeIfPresent([ItemField].self, forKey: .fields) ?? []
        favorite = try container.decodeIfPresent(Bool.self, forKey: .favorite) ?? false
        tags = try container.decodeIfPresent([String].self, forKey: .tags) ?? []
    }

    func value(_ name: String) -> String { fields.first { $0.name == name }?.value ?? "" }
    var hasCode: Bool { fields.contains { $0.kind == "otp" } }
    var key: String { "\(vault):\(id)" }
}

struct OneTimeCode: Decodable, Sendable {
    let code: String
    let period: UInt64
    let remainingMs: UInt64

    enum CodingKeys: String, CodingKey { case code, period, remainingMs = "remaining_ms" }
}

struct CreatedVault: Sendable, Identifiable {
    let vault: VaultInfo
    let recoveryKit: String
    var upgraded = false
    var id: String { vault.id }
}

struct ImportPreview: Sendable {
    let source: String
    let newCount: Int
    let updatedCount: Int
    let duplicates: Int
    let notes: [String]

    init(_ report: [String: Any]) {
        let sources = ["bitwarden": "Bitwarden", "one-password": "1Password", "onepassword": "1Password", "apple-passwords": "Apple Passwords", "csv": "CSV"]
        let raw = report["source"] as? String ?? "csv"
        source = sources[raw] ?? raw
        newCount = (report["new"] as? [String: Int] ?? [:]).values.reduce(0, +)
        updatedCount = (report["updated"] as? [String: Int] ?? [:]).values.reduce(0, +)
        duplicates = report["duplicates"] as? Int ?? 0
        notes = ["skipped", "warnings", "dropped"].flatMap { key in
            (report[key] as? [[String: Any]] ?? []).compactMap { tally -> String? in
                let count = tally["count"] as? Int ?? 0
                guard let word = (count == 1 ? tally["one"] : tally["many"]) as? String else { return nil }
                return "\(count) \(word)"
            }
        }
    }
}

enum ItemKinds {
    static let names: [String: String] = [
        "login": "Login", "card": "Card", "note": "Secure note", "ssh": "SSH key", "identity": "Identity",
        "passkey": "Passkey", "api": "API credential", "database": "Database", "server": "Server", "wifi": "Wi‑Fi",
        "license": "Software license", "bank": "Bank account", "document": "Document", "passport": "Passport",
        "driver-license": "Driver’s license", "membership": "Membership", "crypto": "Crypto wallet", "id-document": "ID document",
    ]

    static let symbols: [String: String] = [
        "login": "key.horizontal", "card": "creditcard", "note": "note.text", "ssh": "terminal", "identity": "person.text.rectangle",
        "passkey": "person.badge.key", "api": "curlybraces", "database": "cylinder.split.1x2", "server": "server.rack", "wifi": "wifi",
        "license": "checkmark.seal", "bank": "building.columns", "document": "doc", "passport": "globe", "driver-license": "car",
        "membership": "person.crop.square", "crypto": "bitcoinsign.circle", "id-document": "person.crop.rectangle",
    ]

    static func name(_ kind: String) -> String { names[kind] ?? kind.capitalized }
    static func symbol(_ kind: String) -> String { symbols[kind] ?? "square.dashed" }
}

enum FieldNames {
    static func title(_ name: String) -> String {
        switch name {
        case "otp": "One-time code"
        case "url": "Website"
        case "cvv": "CVV"
        case "pin": "PIN"
        case "ssid": "Network name"
        case "iban": "IBAN"
        case "swift": "SWIFT"
        default: name.replacingOccurrences(of: "-", with: " ").capitalized
        }
    }
}

enum CredentialDomain {
    static func host(_ value: String) -> String? {
        let input = value.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !input.isEmpty, !input.contains("\\"),
              input.unicodeScalars.allSatisfy({ !CharacterSet.controlCharacters.contains($0) }) else { return nil }
        let candidate = input.contains("://") ? input : "https://" + input
        guard let components = URLComponents(string: candidate),
              let scheme = components.scheme?.lowercased(), ["https", "http"].contains(scheme),
              components.user == nil, components.password == nil,
              var host = components.url?.host?.lowercased(), !host.isEmpty else { return nil }
        if host.hasSuffix(".") { host.removeLast() }
        guard !host.isEmpty, !host.hasSuffix("."), !host.contains(".."),
              host.unicodeScalars.allSatisfy({ $0.isASCII && !CharacterSet.whitespacesAndNewlines.contains($0) }),
              !host.contains("%") else { return nil }
        return host
    }
}

struct ItemListing: Decodable, Sendable {
    let items: [Item]
    let unreadable: Int

    private struct Row: Decodable {
        let item: Item?
        init(from decoder: Decoder) throws { item = try? Item(from: decoder) }
    }

    enum CodingKeys: String, CodingKey { case items }

    init(from decoder: Decoder) throws {
        let rows = try decoder.container(keyedBy: CodingKeys.self).decode([Row].self, forKey: .items)
        items = rows.compactMap(\.item)
        unreadable = rows.count - items.count
    }

    private init(items: [Item], unreadable: Int) {
        self.items = items
        self.unreadable = unreadable
    }

    func tagged(vault: String) -> ItemListing {
        ItemListing(items: Self.ordered(items.map { var item = $0; item.vault = vault; return item }), unreadable: unreadable)
    }

    static func ordered(_ items: [Item]) -> [Item] {
        items.sorted { ($0.favorite ? 0 : 1, $0.label.lowercased(), $0.id) < ($1.favorite ? 0 : 1, $1.label.lowercased(), $1.id) }
    }
}

struct PastedVault: Codable, Hashable, Identifiable, Sendable {
    let name: String
    let idPrefix: String?
    var id: String { idPrefix.map { "\(name)·\($0)" } ?? name }

    static func parse(_ text: String) -> [PastedVault] {
        var seen = Set<String>()
        return text.split(whereSeparator: \.isNewline).compactMap { line -> PastedVault? in
            let parts = line.split(whereSeparator: { $0 == "\t" || $0 == " " }).map(String.init)
            guard parts.count >= 2, VaultName.problem(parts[0]) == nil,
                  parts[1].count == 8, parts[1].allSatisfy({ $0.isHexDigit && !$0.isUppercase }),
                  !parts.contains("removed"), !parts.contains(where: { $0.hasPrefix("unavailable") }) else { return nil }
            let vault = PastedVault(name: parts[0], idPrefix: parts[1])
            return seen.insert(vault.id).inserted ? vault : nil
        }
    }
}

struct BatchJoin: Equatable, Sendable {
    struct Entry: Identifiable, Equatable, Sendable {
        enum State: Equatable, Sendable { case queued, listening(expires: Date), joined(VaultInfo), failed(String) }
        let vault: PastedVault
        let selector: String
        var code: String
        var state: State = .queued
        var id: String { vault.id }
        var joined: Bool { if case .joined = state { true } else { false } }
    }

    var entries: [Entry]
    var halted: String?
    var renewals = 0

    init(_ vaults: [PastedVault], codes: [String], among listed: [PastedVault] = []) {
        let names = Dictionary(grouping: Set(vaults + listed), by: \.name)
        entries = zip(vaults, codes).map { vault, code in
            let selector = (names[vault.name]?.count ?? 0) > 1 ? vault.idPrefix ?? vault.name : vault.name
            return Entry(vault: vault, selector: selector, code: code)
        }
    }

    var remaining: [Entry] { entries.filter { !$0.joined } }
    var finished: Bool { entries.allSatisfy(\.joined) }

    var command: String {
        remaining.map { "deadbolt approve \($0.code) --vault \($0.selector)" }.joined(separator: " &&\n")
    }

    func matches(_ joined: VaultInfo, _ entry: Entry) -> Bool {
        if let prefix = entry.vault.idPrefix { return joined.id.hasPrefix(prefix) }
        return joined.name == entry.vault.name
    }
}
