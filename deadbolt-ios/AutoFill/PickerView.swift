import SwiftUI

private enum ExtensionTheme {
    static let background = Color(red: 0.075, green: 0.085, blue: 0.083)
    static let surface = Color(red: 0.12, green: 0.135, blue: 0.13)
    static let accent = Color(red: 0.76, green: 0.84, blue: 0.55)
    static let ink = Color(red: 0.94, green: 0.93, blue: 0.87)
    static let secondary = Color(red: 0.64, green: 0.68, blue: 0.64)
}

struct PickerView: View {
    @Bindable var model: PickerModel
    @State private var showingManualOverride = false

    var body: some View {
        NavigationStack {
            content
                .foregroundStyle(ExtensionTheme.ink)
                .background(ExtensionTheme.background.ignoresSafeArea())
                .navigationTitle(model.title)
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    if case .configured = model.phase {
                        ToolbarItem(placement: .confirmationAction) {
                            Button("Done") { model.finish() }
                        }
                    } else {
                        ToolbarItem(placement: .cancellationAction) {
                            Button("Cancel") { model.cancel() }
                        }
                    }
                }
                .navigationDestination(isPresented: $showingManualOverride) {
                    ManualOverrideListView(model: model)
                }
        }
        .tint(ExtensionTheme.accent)
        .preferredColorScheme(.dark)
        .sheet(item: $model.pendingOverride) { candidate in
            OverrideConfirmationView(
                candidate: candidate,
                requestingDisplay: model.requestingDisplay,
                isOneTimeCode: model.isOneTimeCodeRequest,
                onConfirm: { model.confirmOverride() },
                onCancel: { model.cancelOverride() }
            )
        }
    }

    @ViewBuilder private var content: some View {
        switch model.phase {
        case .locked:
            VStack(spacing: 18) {
                Image(systemName: "faceid")
                    .font(.system(size: 48))
                    .foregroundStyle(ExtensionTheme.accent)
                Text("Unlock Deadbolt to fill")
                    .foregroundStyle(ExtensionTheme.secondary)
                Button("Unlock") { model.triggerUnlock() }
                    .buttonStyle(.borderedProminent)
                    .foregroundStyle(ExtensionTheme.background)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        case let .configured(vaultCount):
            ContentUnavailableView(
                "Deadbolt is on",
                systemImage: "checkmark.shield",
                description: Text(
                    vaultCount > 0
                        ? "Deadbolt will offer your logins and one-time codes above the keyboard."
                        : "Open and unlock Deadbolt once to sync your logins for AutoFill."
                )
            )
        case let .failed(message):
            ContentUnavailableView(
                "Can’t fill",
                systemImage: "exclamationmark.lock",
                description: Text(message)
            )
        case .choosing:
            List {
                if model.strictCandidates.isEmpty {
                    Text(model.emptySiteMessage)
                        .foregroundStyle(ExtensionTheme.secondary)
                        .listRowBackground(ExtensionTheme.surface)
                } else {
                    Section("For \(model.requestingDisplay)") {
                        ForEach(model.strictCandidates) { candidate in
                            CandidateRow(candidate: candidate, showVault: model.showsVaultLabels) {
                                model.select(candidate)
                            }
                        }
                    }
                    .listRowBackground(ExtensionTheme.surface)
                }
                if !model.unmatchedCandidates.isEmpty {
                    Section {
                        Button {
                            showingManualOverride = true
                        } label: {
                            HStack {
                                Label(model.overrideButtonTitle, systemImage: "magnifyingglass")
                                Spacer()
                                Image(systemName: "chevron.right")
                                    .font(.footnote.weight(.semibold))
                                    .foregroundStyle(ExtensionTheme.secondary)
                            }
                        }
                    } footer: {
                        Text("Choosing an account saved for another site requires confirmation before filling.")
                    }
                    .listRowBackground(ExtensionTheme.surface)
                }
            }
            .scrollContentBackground(.hidden)
            .background(ExtensionTheme.background)
        }
    }
}

private struct ManualOverrideListView: View {
    @Bindable var model: PickerModel
    @State private var query = ""

    private var filtered: [PickerModel.Candidate] {
        let all = model.strictCandidates + model.unmatchedCandidates
        guard !query.isEmpty else { return all }
        let words = query.lowercased().split(whereSeparator: \.isWhitespace)
        return all.filter { candidate in
            let text = ([candidate.record.title, candidate.record.username] + candidate.record.origins.map(\.displayHost))
                .joined(separator: " ")
                .lowercased()
            return words.allSatisfy { text.contains($0) }
        }
    }

    var body: some View {
        List {
            if filtered.isEmpty {
                Text(query.isEmpty ? "No saved accounts available." : "No results for “\(query)”.")
                    .foregroundStyle(ExtensionTheme.secondary)
                    .listRowBackground(ExtensionTheme.surface)
            } else {
                ForEach(filtered) { candidate in
                    CandidateRow(candidate: candidate, showVault: model.showsVaultLabels, showSite: true) {
                        model.select(candidate)
                    }
                    .listRowBackground(ExtensionTheme.surface)
                }
            }
        }
        .scrollContentBackground(.hidden)
        .background(ExtensionTheme.background)
        .searchable(text: $query, prompt: model.searchPrompt)
        .navigationTitle(model.isOneTimeCodeRequest ? "All Codes" : "All Logins")
        .navigationBarTitleDisplayMode(.inline)
    }
}

private struct CandidateRow: View {
    let candidate: PickerModel.Candidate
    let showVault: Bool
    var showSite = false
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(candidate.record.title)
                        .foregroundStyle(ExtensionTheme.ink)
                        .lineLimit(1)
                    let parts = [
                        candidate.record.username.isEmpty ? nil : candidate.record.username,
                        showSite ? candidate.savedSitesDisplay : nil,
                        showVault ? candidate.vault.manifest.name : nil,
                    ].compactMap { $0 }
                    if !parts.isEmpty {
                        Text(parts.joined(separator: " · "))
                            .font(.subheadline)
                            .foregroundStyle(ExtensionTheme.secondary)
                            .lineLimit(1)
                    }
                }
                Spacer(minLength: 0)
                if candidate.record.hasTotp {
                    Image(systemName: "clock.badge.checkmark")
                        .foregroundStyle(ExtensionTheme.secondary)
                        .accessibilityLabel("Has one-time code")
                }
            }
        }
    }
}

private struct OverrideConfirmationView: View {
    let candidate: PickerModel.Candidate
    let requestingDisplay: String
    let isOneTimeCode: Bool
    let onConfirm: () -> Void
    let onCancel: () -> Void

    var body: some View {
        NavigationStack {
            List {
                Section {
                    HStack(spacing: 12) {
                        Image(systemName: "exclamationmark.triangle.fill")
                            .font(.title2)
                            .foregroundStyle(.orange)
                        Text("This \(isOneTimeCode ? "one-time code" : "login") isn’t saved for the requesting site or app. Check both destinations before filling.")
                            .font(.callout)
                            .foregroundStyle(ExtensionTheme.ink)
                    }
                    .padding(.vertical, 4)
                }
                .listRowBackground(ExtensionTheme.surface)

                Section("Destination Check") {
                    LabeledContent("Account", value: candidate.record.username.isEmpty ? candidate.record.title : candidate.record.username)
                    LabeledContent("Saved site", value: candidate.savedSitesDisplay)
                    LabeledContent("Requesting", value: requestingDisplay)
                }
                .listRowBackground(ExtensionTheme.surface)

                Section {
                    Button(role: .destructive, action: onConfirm) {
                        Text(isOneTimeCode ? "Fill Code Anyway" : "Fill Password Anyway")
                            .frame(maxWidth: .infinity)
                    }
                    Button("Cancel", role: .cancel, action: onCancel)
                        .frame(maxWidth: .infinity)
                }
                .listRowBackground(ExtensionTheme.surface)
            }
            .scrollContentBackground(.hidden)
            .background(ExtensionTheme.background)
            .navigationTitle("Confirm Destination")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel", action: onCancel)
                }
            }
        }
        .tint(ExtensionTheme.accent)
        .preferredColorScheme(.dark)
    }
}
