import SwiftUI
import FirebaseFirestore

struct ProfileSheet: View {
    @Environment(AuthService.self) private var auth
    @Environment(HealthKitService.self) private var healthKit
    @Environment(\.dismiss) private var dismiss

    @State private var showSignOutConfirmation = false
    @State private var displayName = ""
    @State private var isSaving = false
    @State private var savedName = false

    var body: some View {
        NavigationStack {
            List {
                // Avatar + email
                Section {
                    HStack(spacing: 14) {
                        AsyncImage(url: auth.photoURL) { image in
                            image
                                .resizable()
                                .scaledToFill()
                        } placeholder: {
                            Image(systemName: "person.circle.fill")
                                .resizable()
                                .foregroundStyle(.secondary)
                        }
                        .frame(width: 56, height: 56)
                        .clipShape(Circle())

                        VStack(alignment: .leading, spacing: 2) {
                            Text(auth.displayName)
                                .font(.title3)
                                .fontWeight(.semibold)
                            Text(auth.email)
                                .font(.callout)
                                .foregroundStyle(.secondary)
                        }
                    }
                    .padding(.vertical, 4)
                }

                // Display name
                Section("Display Name") {
                    HStack {
                        TextField("Your name", text: $displayName)
                            .textContentType(.name)
                            .autocorrectionDisabled()

                        if isSaving {
                            ProgressView()
                                .scaleEffect(0.8)
                        } else if savedName {
                            Image(systemName: "checkmark.circle.fill")
                                .foregroundStyle(.brand)
                        }
                    }

                    Button("Save") {
                        Task { await saveName() }
                    }
                    .disabled(displayName.trimmingCharacters(in: .whitespaces).isEmpty || isSaving)
                }

                // Info
                Section {
                    HStack {
                        Text("Budget Source")
                        Spacer()
                        Text(healthKit.isAuthorized ? "Apple Health" : "Manual Steps")
                            .foregroundStyle(.secondary)
                    }

                    HStack {
                        Text("Timezone")
                        Spacer()
                        Text(TimeZone.current.identifier)
                            .foregroundStyle(.secondary)
                    }
                }

                // Sign out
                Section {
                    Button(role: .destructive) {
                        showSignOutConfirmation = true
                    } label: {
                        HStack {
                            Spacer()
                            Text("Sign Out")
                            Spacer()
                        }
                    }
                }
            }
            .navigationTitle("Profile")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Done") { dismiss() }
                }
            }
            .confirmationDialog("Sign Out", isPresented: $showSignOutConfirmation) {
                Button("Sign Out", role: .destructive) {
                    auth.signOut()
                    dismiss()
                }
            } message: {
                Text("Are you sure you want to sign out?")
            }
            .task { await loadName() }
        }
    }

    private func loadName() async {
        guard let userId = auth.userId else { return }
        let db = Firestore.firestore()
        if let doc = try? await db.collection("user_settings").document(userId).getDocument(),
           let name = doc.data()?["displayName"] as? String {
            displayName = name
        } else {
            displayName = auth.displayName
        }
    }

    private func saveName() async {
        guard let userId = auth.userId else { return }
        let trimmed = displayName.trimmingCharacters(in: .whitespaces)
        guard !trimmed.isEmpty else { return }

        isSaving = true
        let db = Firestore.firestore()
        try? await db.collection("user_settings").document(userId).setData([
            "displayName": trimmed,
        ], merge: true)
        isSaving = false
        savedName = true

        Task {
            try? await Task.sleep(for: .seconds(2))
            savedName = false
        }
    }
}

#Preview {
    ProfileSheet()
        .environment(AuthService.preview)
        .environment(HealthKitService.preview)
}
