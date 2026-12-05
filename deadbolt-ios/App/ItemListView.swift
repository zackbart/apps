import SwiftUI

enum BrowserSheet: Identifiable {
    case settings, vaults, newItem(vault: String), edit(Item)

    var id: String {
        switch self {
        case .settings: "settings"
        case .vaults: "vaults"
        case .newItem(let vault): "new-\(vault)"
        case .edit(let item): "edit-\(item.key)"
        }
    }
}

enum SidebarSelection: Hashable {
    case all, vault(String)
}

struct VaultBrowser: View {
    @EnvironmentObject var store: VaultStore
    @Environment(\.horizontalSizeClass) private var sizeClass
    @State private var selection: String?
    @State private var search = ""
    @State private var sheet: BrowserSheet?
    @State private var notice: CopyNotice?
    @ScaledMetric(relativeTo: .body) private var railWidth = 240.0
    @ScaledMetric(relativeTo: .body) private var listWidth = 340.0

    private var selected: Item? { selection.flatMap { key in store.items.first { $0.key == key } } }
    private var split: Bool { sizeClass == .regular }

    var body: some View {
        GeometryReader { proxy in
            let rail = split && proxy.size.width >= 820
            HStack(spacing: 0) {
                if rail {
                    NavigationStack { VaultSidebar(sheet: $sheet) }
                        .frame(width: min(railWidth, 300))
                    divider
                }
                NavigationStack {
                    ItemListView(selection: $selection, search: $search, sheet: $sheet, showsRowChevron: !split, picksVault: !rail, copied: show)
                        .navigationDestination(item: split ? .constant(nil) : $selection) { key in
                            if let item = store.items.first(where: { $0.key == key }) { detail(item) }
                        }
                }
                .frame(width: split ? min(listWidth, proxy.size.width * 0.42) : nil)
                if split {
                    divider
                    NavigationStack {
                        if let selected { detail(selected) } else { placeholder }
                    }
                }
            }
        }
        .overlay(alignment: .bottom) {
            if let notice {
                Label(notice.text, systemImage: "checkmark")
                    .font(.subheadline.weight(.semibold)).foregroundStyle(Theme.background)
                    .padding(.horizontal, 16).padding(.vertical, 10)
                    .background(Theme.accent, in: Capsule())
                    .padding(.bottom, 24).padding(.horizontal, 16)
                    .transition(.move(edge: .bottom).combined(with: .opacity))
            }
        }
        .animation(.snappy, value: notice)
        .sensoryFeedback(.success, trigger: notice)
        .onChange(of: store.items) { _, items in
            if let selection, !items.contains(where: { $0.key == selection }) { self.selection = nil }
        }
        .onChange(of: store.vaultFilter) { _, _ in
            if let selected, !store.visibleVaults.contains(where: { $0.id == selected.vault }) { selection = nil }
        }
        .sheet(item: $sheet) { sheet in
            switch sheet {
            case .settings: SettingsView()
            case .vaults: NavigationStack { VaultsView() }
            case .newItem(let vault): ItemEditor(item: nil, vault: vault)
            case .edit(let item): ItemEditor(item: item, vault: item.vault)
            }
        }
    }

    private var divider: some View {
        Rectangle().fill(Theme.secondary.opacity(0.15)).frame(width: 1).ignoresSafeArea()
    }

    private var placeholder: some View {
        ContentUnavailableView("No item selected", systemImage: "key.horizontal", description: Text(store.items.isEmpty ? "Add an item to get started." : "Choose an item to see its details."))
            .foregroundStyle(Theme.secondary)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Theme.background)
    }

    private func detail(_ item: Item) -> some View {
        ItemDetailView(item: item, edit: { sheet = .edit($0) }).id(item.key)
    }

    private func show(_ text: String) {
        let next = CopyNotice(text: text)
        notice = next
        Task {
            try? await Task.sleep(for: .seconds(1.6))
            if notice == next { notice = nil }
        }
    }
}

struct CopyNotice: Equatable {
    let id = UUID()
    let text: String
}

struct VaultSidebar: View {
    @EnvironmentObject var store: VaultStore
    @Binding var sheet: BrowserSheet?

    private var selection: Binding<SidebarSelection?> {
        Binding(get: { store.vaultFilter.map(SidebarSelection.vault) ?? .all }, set: { picked in
            guard let picked else { return }
            if case .vault(let name) = picked { store.vaultFilter = name } else { store.vaultFilter = nil }
        })
    }

    var body: some View {
        List(selection: selection) {
            Section {
                if store.vaults.count > 1 {
                    row("All Vaults", symbol: "square.stack.3d.up", count: store.items.count).tag(SidebarSelection.all)
                }
                ForEach(store.vaults) { vault in
                    row(store.vaultLabel(vault.id), symbol: vault.default ? "star" : "tray", count: store.items.filter { $0.vault == vault.id }.count)
                        .tag(SidebarSelection.vault(vault.id))
                }
            }
            Section {
                Button { sheet = .vaults } label: { Label("Manage Vaults", systemImage: "slider.horizontal.3") }
            }
        }
        .scrollContentBackground(.hidden)
        .background(Theme.background)
        .navigationTitle("Vaults")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarLeading) {
                Button { sheet = .settings } label: { Image(systemName: "gearshape") }.accessibilityLabel("Settings")
            }
        }
    }

    private func row(_ name: String, symbol: String, count: Int) -> some View {
        Label { Text(name).lineLimit(2) } icon: { Image(systemName: symbol).foregroundStyle(Theme.accent) }
            .badge(count)
    }
}

struct ItemListView: View {
    @EnvironmentObject var store: VaultStore
    @Binding var selection: String?
    @Binding var search: String
    @Binding var sheet: BrowserSheet?
    let showsRowChevron: Bool
    let picksVault: Bool
    let copied: (String) -> Void

    private var title: String {
        if let filter = store.vaultFilter { return store.vaultLabel(filter) }
        return store.vaults.count > 1 ? "All Vaults" : store.vaults.first?.name ?? "Deadbolt"
    }

    private var visible: [Item] {
        let ids = Set(store.visibleVaults.map(\.id))
        let query = search.trimmingCharacters(in: .whitespacesAndNewlines)
        return store.items.filter { item in
            ids.contains(item.vault) && (query.isEmpty || "\(item.label) \(item.detail ?? "") \(item.tags.joined(separator: " "))".localizedCaseInsensitiveContains(query))
        }
    }

    var body: some View {
        List {
            if store.vaults.isEmpty {
                ContentUnavailableView {
                    Label("No vaults yet", systemImage: "tray")
                } description: {
                    Text("Create a vault or join one from another device.")
                } actions: {
                    Button("Manage Vaults") { sheet = .vaults }.buttonStyle(.borderedProminent).foregroundStyle(Theme.background)
                }.listRowBackground(Theme.background)
            } else if visible.isEmpty && !store.loadingItems {
                ContentUnavailableView {
                    Label(search.isEmpty ? "Nothing here yet" : "No matches", systemImage: search.isEmpty ? "key.horizontal" : "magnifyingglass")
                } description: {
                    Text(search.isEmpty ? "Add an item, or import passwords from Settings." : "Try a different name, username or tag.")
                }.listRowBackground(Theme.background)
            } else {
                ForEach(visible, id: \.key) { item in
                    Button { selection = item.key } label: {
                        HStack(spacing: 8) {
                            ItemRow(item: item, vaultLabel: store.showsVaultLabels ? store.vaultLabel(item.vault) : nil)
                            if showsRowChevron {
                                Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(Theme.secondary.opacity(0.6)).accessibilityHidden(true)
                            }
                        }.contentShape(Rectangle())
                    }
                        .buttonStyle(.plain)
                        .accessibilityAddTraits(selection == item.key && !showsRowChevron ? .isSelected : [])
                        .listRowBackground(selection == item.key && !showsRowChevron ? Theme.surface : Theme.background)
                        .listRowSeparatorTint(Theme.secondary.opacity(0.15))
                        .contextMenu { copyMenu(item) }
                        .swipeActions(edge: .leading, allowsFullSwipe: true) {
                            Button { copySecret(item) } label: { Label("Copy Password", systemImage: "key") }.tint(Theme.accent)
                        }
                }
            }
        }
        .listStyle(.plain)
        .listSectionSeparator(.hidden, edges: .top)
        .scrollContentBackground(.hidden)
        .background(Theme.background)
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(.inline)
        .toolbarTitleMenu {
            if picksVault && store.vaults.count > 1 {
                Picker("Vault", selection: $store.vaultFilter) {
                    Label("All Vaults", systemImage: "square.stack.3d.up").tag(String?.none)
                    ForEach(store.vaults) { vault in
                        Label(store.vaultLabel(vault.id), systemImage: vault.default ? "star" : "tray").tag(Optional(vault.id))
                    }
                }
            }
            Button { sheet = .vaults } label: { Label("Manage Vaults", systemImage: "slider.horizontal.3") }
        }
        .searchable(text: $search, placement: .navigationBarDrawer(displayMode: .always), prompt: "Search")
        .refreshable { await store.sync() }
        .toolbar {
            if picksVault {
                ToolbarItem(placement: .topBarLeading) {
                    Button { sheet = .settings } label: { Image(systemName: "gearshape") }.accessibilityLabel("Settings")
                }
            }
            ToolbarItemGroup(placement: .topBarTrailing) {
                Button { Task { await store.lock() } } label: { Image(systemName: "lock") }.accessibilityLabel("Lock")
                Button { sheet = .newItem(vault: store.vaultFilter ?? store.defaultVault?.id ?? "") } label: { Image(systemName: "plus") }
                    .accessibilityLabel("New item").disabled(store.vaults.isEmpty)
            }
        }
    }

    @ViewBuilder
    private func copyMenu(_ item: Item) -> some View {
        Button { copySecret(item) } label: { Label("Copy Password", systemImage: "key") }
        if item.kind == "login" {
            if let username = item.detail, !username.isEmpty {
                Button { VaultStore.copy(username); copied("Username copied") } label: { Label("Copy Username", systemImage: "person") }
            }
            Button { copyCode(item) } label: { Label("Copy Code", systemImage: "clock") }
        }
    }

    private func copySecret(_ item: Item) {
        Task {
            var label = "Password"
            let done = try? await store.copySecret {
                let full = try await store.item(item)
                guard let field = full.fields.first(where: { $0.isSecret && $0.kind != "otp" && !$0.value.isEmpty }) else { return nil }
                label = FieldNames.title(field.name)
                return field.value
            }
            switch done {
            case true?: copied("\(label) copied")
            case false?: if store.phase == .unlocked { store.notice = "\(item.label) has no password to copy." }
            case nil: store.notice = "Deadbolt couldn’t copy the password for \(item.label)."
            }
        }
    }

    private func copyCode(_ item: Item) {
        Task {
            let done = try? await store.copySecret { try await store.code(for: item).code }
            switch done {
            case true?: copied("Code copied")
            case false?: break
            case nil: store.notice = "\(item.label) has no one-time code."
            }
        }
    }
}

struct ItemRow: View {
    let item: Item
    let vaultLabel: String?
    @Environment(\.dynamicTypeSize) private var typeSize
    @ScaledMetric(relativeTo: .body) private var tile = 40

    var body: some View {
        if typeSize.isAccessibilitySize {
            VStack(alignment: .leading, spacing: 6) {
                HStack(spacing: 10) {
                    icon
                    if let vaultLabel { vaultChip(vaultLabel) }
                    if item.favorite { star }
                }
                Text(item.label).font(.headline).foregroundStyle(Theme.ink).lineLimit(6)
                if let detail = item.detail, !detail.isEmpty {
                    Text(detail).font(.subheadline).foregroundStyle(Theme.secondary).lineLimit(4)
                }
            }.padding(.vertical, 6)
        } else {
            HStack(spacing: 14) {
                icon
                VStack(alignment: .leading, spacing: 3) {
                    HStack(spacing: 6) {
                        Text(item.label).font(.headline).foregroundStyle(Theme.ink).lineLimit(3)
                        if item.favorite { star }
                    }
                    if let detail = item.detail, !detail.isEmpty {
                        Text(detail).font(.subheadline).foregroundStyle(Theme.secondary).lineLimit(1).truncationMode(.middle)
                    }
                }
                Spacer(minLength: 4)
                if let vaultLabel { vaultChip(vaultLabel) }
            }.padding(.vertical, 4)
        }
    }

    private var icon: some View {
        Image(systemName: ItemKinds.symbol(item.kind))
            .font(.body.weight(.medium)).foregroundStyle(Theme.accent)
            .frame(width: tile, height: tile).background(Theme.surface, in: RoundedRectangle(cornerRadius: tile * 0.28))
    }

    private var star: some View {
        Image(systemName: "star.fill").font(.caption2).foregroundStyle(Theme.secondary).accessibilityLabel("Favorite")
    }

    private func vaultChip(_ label: String) -> some View {
        Text(label).font(.caption2.weight(.medium)).foregroundStyle(Theme.secondary).lineLimit(1).fixedSize()
            .padding(.horizontal, 7).padding(.vertical, 3)
            .background(Theme.surface, in: Capsule())
    }
}
