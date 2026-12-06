import AuthenticationServices
import SwiftUI
import UIKit

struct AutoFillSettingsSection: View {
    @EnvironmentObject var store: VaultStore
    @Environment(\.scenePhase) private var scenePhase
    @State private var enabled = false

    var body: some View {
        Section {
            Button {
                Task { await openSettings() }
            } label: {
                HStack {
                    Label("AutoFill Passwords", systemImage: "key.fill")
                    Spacer()
                    Text(enabled ? "On" : "Off")
                        .foregroundStyle(enabled ? Theme.accent : Theme.secondary)
                    Image(systemName: "chevron.right")
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(Theme.secondary)
                }
            }
            if let error = store.autoFillError {
                Text(error).font(.footnote).foregroundStyle(.orange)
            }
        } header: {
            Text("AutoFill")
        } footer: {
            Text("Fill passwords and one-time codes in Safari and apps. Enable Deadbolt in Settings → General → AutoFill & Passwords.")
        }
        .listRowBackground(Theme.surface)
        .task { await checkStatus() }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active { Task { await checkStatus() } }
        }
    }

    private func checkStatus() async {
        let isEnabled = await AutoFillCoordinator.isCredentialProviderEnabled()
        let changed = isEnabled != enabled
        enabled = isEnabled
        if isEnabled {
            if changed { store.refreshAutoFillNow() }
        } else {
            await store.clearAutoFillIfDisabled()
        }
    }

    private func openSettings() async {
        do {
            try await ASSettingsHelper.openCredentialProviderAppSettings()
        } catch {
            if let url = URL(string: UIApplication.openSettingsURLString) {
                await UIApplication.shared.open(url)
            }
        }
    }
}
