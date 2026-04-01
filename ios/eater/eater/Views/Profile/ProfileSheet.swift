import SwiftUI
import FirebaseFirestore

struct ProfileSheet: View {
    @Environment(AuthService.self) private var auth
    @Environment(HealthKitService.self) private var healthKit
    @Environment(MacroGoalsService.self) private var macroGoals
    @Environment(\.dismiss) private var dismiss

    @State private var showSignOutConfirmation = false
    @State private var displayName = ""
    @State private var isSaving = false
    @State private var savedName = false

    // Macro goal inputs
    @State private var proteinGoal = ""
    @State private var carbsGoal = ""
    @State private var fatGoal = ""
    @State private var isSavingMacros = false
    @State private var savedMacros = false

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

                // Macro Goals
                Section {
                    HStack {
                        Label {
                            Text("Protein")
                                .font(.callout)
                        } icon: {
                            Image(systemName: "fish.fill")
                                .font(.caption)
                                .foregroundStyle(.protein)
                        }
                        Spacer()
                        TextField("—", text: $proteinGoal)
                            .keyboardType(.numberPad)
                            .multilineTextAlignment(.trailing)
                            .frame(width: 60)
                            .monospacedDigit()
                        Text("g")
                            .foregroundStyle(.secondary)
                    }

                    HStack {
                        Label {
                            Text("Carbs")
                                .font(.callout)
                        } icon: {
                            Image(systemName: "leaf.fill")
                                .font(.caption)
                                .foregroundStyle(.carbs)
                        }
                        Spacer()
                        TextField("—", text: $carbsGoal)
                            .keyboardType(.numberPad)
                            .multilineTextAlignment(.trailing)
                            .frame(width: 60)
                            .monospacedDigit()
                        Text("g")
                            .foregroundStyle(.secondary)
                    }

                    HStack {
                        Label {
                            Text("Fat")
                                .font(.callout)
                        } icon: {
                            Image(systemName: "drop.fill")
                                .font(.caption)
                                .foregroundStyle(.fat)
                        }
                        Spacer()
                        TextField("—", text: $fatGoal)
                            .keyboardType(.numberPad)
                            .multilineTextAlignment(.trailing)
                            .frame(width: 60)
                            .monospacedDigit()
                        Text("g")
                            .foregroundStyle(.secondary)
                    }

                    Button {
                        Task { await saveMacroGoals() }
                    } label: {
                        HStack {
                            if isSavingMacros {
                                ProgressView()
                                    .scaleEffect(0.8)
                            } else if savedMacros {
                                Image(systemName: "checkmark.circle.fill")
                                    .foregroundStyle(.brand)
                                Text("Saved")
                            } else {
                                Text("Save Goals")
                            }
                        }
                    }
                    .disabled(isSavingMacros)
                } header: {
                    Text("Macro Goals")
                } footer: {
                    Text("Set daily targets for each macro. Leave empty to skip tracking.")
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
            .task { await loadSettings() }
        }
    }

    private func loadSettings() async {
        guard let userId = auth.userId else { return }
        let db = Firestore.firestore()
        if let doc = try? await db.collection("user_settings").document(userId).getDocument(),
           let data = doc.data() {
            displayName = (data["displayName"] as? String) ?? auth.displayName
            if let p = data["proteinGoalG"] as? Int { proteinGoal = "\(p)" }
            if let c = data["carbsGoalG"] as? Int { carbsGoal = "\(c)" }
            if let f = data["fatGoalG"] as? Int { fatGoal = "\(f)" }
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

    private func saveMacroGoals() async {
        guard let userId = auth.userId else { return }
        isSavingMacros = true

        let protein = Int(proteinGoal)
        let carbs = Int(carbsGoal)
        let fat = Int(fatGoal)

        await macroGoals.saveGoals(proteinG: protein, carbsG: carbs, fatG: fat, userId: userId)

        isSavingMacros = false
        savedMacros = true

        Task {
            try? await Task.sleep(for: .seconds(2))
            savedMacros = false
        }
    }
}

#Preview {
    ProfileSheet()
        .environment(AuthService.preview)
        .environment(HealthKitService.preview)
        .environment(MacroGoalsService())
}
