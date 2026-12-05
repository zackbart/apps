import SwiftUI

struct ItemListView: View {
    @EnvironmentObject var store: VaultStore
    @State private var search = ""
    @State private var adding = false
    @State private var managingVaults = false
    @State private var showingSettings = false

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
        NavigationStack {
            List {
                if store.vaults.isEmpty {
                    ContentUnavailableView {
                        Label("No vaults yet", systemImage: "tray")
                    } description: {
                        Text("Create a vault or join one from another device.")
                    } actions: {
                        Button("Manage Vaults") { managingVaults = true }.buttonStyle(.borderedProminent).foregroundStyle(Theme.background)
                    }.listRowBackground(Theme.background)
                } else if visible.isEmpty && !store.loadingItems {
                    ContentUnavailableView {
                        Label(search.isEmpty ? "Nothing here yet" : "No matches", systemImage: search.isEmpty ? "key.horizontal" : "magnifyingglass")
                    } description: {
                        Text(search.isEmpty ? "Add an item, or import passwords from Settings." : "Try a different name, username or tag.")
                    }.listRowBackground(Theme.background)
                } else {
                    ForEach(visible) { item in
                        NavigationLink(value: item) { ItemRow(item: item, vaultLabel: store.showsVaultLabels ? store.vaultLabel(item.vault) : nil) }
                            .listRowBackground(Theme.background)
                            .listRowSeparatorTint(Theme.secondary.opacity(0.15))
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
                if store.vaults.count > 1 {
                    Picker("Vault", selection: $store.vaultFilter) {
                        Label("All Vaults", systemImage: "square.stack.3d.up").tag(String?.none)
                        ForEach(store.vaults) { vault in
                            Label(store.vaultLabel(vault.id), systemImage: vault.default ? "star" : "tray").tag(Optional(vault.id))
                        }
                    }
                }
                Button { managingVaults = true } label: { Label("Manage Vaults", systemImage: "slider.horizontal.3") }
            }
            .searchable(text: $search, placement: .navigationBarDrawer(displayMode: .automatic), prompt: "Search")
            .refreshable { await store.sync() }
            .navigationDestination(for: Item.self) { item in ItemDetailView(item: item) }
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button { showingSettings = true } label: { Image(systemName: "gearshape") }.accessibilityLabel("Settings")
                }
                ToolbarItemGroup(placement: .topBarTrailing) {
                    Button { store.lock() } label: { Image(systemName: "lock") }.accessibilityLabel("Lock")
                    Button { adding = true } label: { Image(systemName: "plus") }.accessibilityLabel("New item").disabled(store.vaults.isEmpty)
                }
            }
            .sheet(isPresented: $adding) { ItemEditor(item: nil, vault: store.vaultFilter ?? store.defaultVault?.id ?? "") }
            .sheet(isPresented: $managingVaults) { NavigationStack { VaultsView() } }
            .sheet(isPresented: $showingSettings) { SettingsView() }
        }
    }
}

struct ItemRow: View {
    let item: Item
    let vaultLabel: String?

    var body: some View {
        HStack(spacing: 14) {
            Image(systemName: ItemKinds.symbol(item.kind))
                .font(.body.weight(.medium)).foregroundStyle(Theme.accent)
                .frame(width: 40, height: 40).background(Theme.surface, in: RoundedRectangle(cornerRadius: 11))
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 6) {
                    Text(item.label).font(.headline).foregroundStyle(Theme.ink).lineLimit(1)
                    if item.favorite { Image(systemName: "star.fill").font(.caption2).foregroundStyle(Theme.secondary).accessibilityLabel("Favorite") }
                }
                if let detail = item.detail, !detail.isEmpty {
                    Text(detail).font(.subheadline).foregroundStyle(Theme.secondary).lineLimit(1)
                }
            }
            Spacer(minLength: 4)
            if let vaultLabel {
                Text(vaultLabel).font(.caption2.weight(.medium)).foregroundStyle(Theme.secondary)
                    .padding(.horizontal, 7).padding(.vertical, 3)
                    .background(Theme.surface, in: Capsule())
            }
        }.padding(.vertical, 4)
    }
}
