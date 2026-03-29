import SwiftUI
import FirebaseFirestore

struct SettingsView: View {
    @Environment(AuthService.self) private var auth
    @Environment(StepsService.self) private var stepsService
    @Environment(HealthKitService.self) private var healthKit
    @Environment(\.dismiss) private var dismiss

    @State private var displayName = ""
    @State private var stepsInput = ""
    @State private var isSavingName = false
    @State private var savedName = false
    @State private var showStepsSaved = false
    @State private var showSignOutConfirmation = false

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: Spacing.lg) {
                    if let error = stepsService.error ?? healthKit.error {
                        errorBanner(error)
                    }

                    nameSection
                    budgetSection
                    healthKitSection
                    signOutSection
                }
                .padding(Spacing.md)
            }
            .scrollDismissesKeyboard(.interactively)
            .navigationTitle("Settings")
            .task {
                guard let userId = auth.userId else { return }
                await stepsService.loadSteps(userId: userId)
                await loadName()
                if healthKit.isAvailable {
                    healthKit.checkAuthorizationStatus()
                    await healthKit.fetchTodaySummary()
                }
            }
            .alert("Sign Out", isPresented: $showSignOutConfirmation) {
                Button("Sign Out", role: .destructive) {
                    auth.signOut()
                }
                Button("Cancel", role: .cancel) {}
            } message: {
                Text("Are you sure you want to sign out?")
            }
        }
    }

    // MARK: - Name Section

    private var nameSection: some View {
        VStack(alignment: .leading, spacing: Spacing.sm) {
            Text("Display Name")
                .font(.headline)

            HStack {
                TextField("Your name", text: $displayName)
                    .textContentType(.name)
                    .autocorrectionDisabled()
                    .padding(Spacing.md)
                    .background(.fill.tertiary, in: RoundedRectangle(cornerRadius: CornerRadius.md))

                Button {
                    Task { await saveName() }
                } label: {
                    if isSavingName {
                        ProgressView()
                    } else if savedName {
                        Image(systemName: "checkmark")
                            .fontWeight(.semibold)
                            .foregroundStyle(.brand)
                    } else {
                        Text("Save")
                    }
                }
                .buttonStyle(.borderedProminent)
                .tint(.brand)
                .disabled(displayName.trimmingCharacters(in: .whitespaces).isEmpty || isSavingName)
            }

            Text(auth.email)
                .font(.caption)
                .foregroundStyle(.secondary)
        }
        .glassCard(alignment: .leading)
    }

    // MARK: - Budget Section

    @ViewBuilder
    private var budgetSection: some View {
        VStack(alignment: .leading, spacing: Spacing.sm) {
            Text("Calorie Budget")
                .font(.headline)

            if healthKit.isAuthorized {
                HStack(spacing: Spacing.sm) {
                    Image(systemName: "heart.circle.fill")
                        .foregroundStyle(.error)
                    Text("Powered by Apple Health")
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                }

                if healthKit.todayTotalCalories > 0 {
                    HStack(spacing: Spacing.lg) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text("\(healthKit.todayTotalCalories)")
                                .font(.title2)
                                .fontWeight(.bold)
                                .foregroundStyle(.brand)
                            Text("kcal today")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        }
                        Spacer()
                        VStack(alignment: .trailing, spacing: 2) {
                            Text("\(healthKit.todaySteps)")
                                .font(.callout)
                                .fontWeight(.semibold)
                            Text("steps")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        }
                        VStack(alignment: .trailing, spacing: 2) {
                            Text("\(healthKit.todayActiveCalories)")
                                .font(.callout)
                                .fontWeight(.semibold)
                                .foregroundStyle(.burn)
                            Text("active")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        }
                    }
                }
            } else {
                // Manual steps fallback
                if showStepsSaved {
                    successBanner("Steps saved!")
                }

                HStack {
                    TextField("Steps per day", text: $stepsInput)
                        .keyboardType(.numberPad)
                        .padding(Spacing.md)
                        .background(.fill.tertiary, in: RoundedRectangle(cornerRadius: CornerRadius.md))

                    Button("Save") {
                        Task { await saveSteps() }
                    }
                    .buttonStyle(.borderedProminent)
                    .tint(.brand)
                    .disabled(stepsInput.isEmpty)
                }

                if stepsService.dailySteps > 0 {
                    Text("\(stepsService.dailySteps.formatted()) steps/day → \(stepsService.dailyStepCalories.formatted()) kcal/day")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }

                Text("Connect Apple Health below for automatic budget tracking.")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
        }
        .glassCard(alignment: .leading)
        .onAppear {
            if stepsService.dailySteps > 0 {
                stepsInput = "\(stepsService.dailySteps)"
            }
        }
        .onChange(of: stepsService.dailySteps) { _, newValue in
            if newValue > 0 && stepsInput.isEmpty {
                stepsInput = "\(newValue)"
            }
        }
    }

    // MARK: - HealthKit Section

    private var healthKitSection: some View {
        VStack(alignment: .leading, spacing: Spacing.sm) {
            HStack {
                Text("Apple Health")
                    .font(.headline)

                Spacer()

                if healthKit.isAuthorized {
                    Text("Connected")
                        .font(.caption2)
                        .fontWeight(.semibold)
                        .foregroundStyle(.success)
                        .padding(.horizontal, Spacing.sm)
                        .padding(.vertical, 2)
                        .background(Color.success.opacity(0.15), in: Capsule())
                }
            }

            if healthKit.isAuthorized {
                HStack(spacing: Spacing.sm) {
                    Button {
                        Task {
                            guard let userId = auth.userId else { return }
                            await healthKit.syncWorkouts(userId: userId)
                            await healthKit.fetchTodaySummary()
                        }
                    } label: {
                        if healthKit.isSyncing {
                            ProgressView()
                        } else {
                            Label("Sync Now", systemImage: "arrow.triangle.2.circlepath")
                        }
                    }
                    .buttonStyle(.borderedProminent)
                    .tint(.brand)
                    .disabled(healthKit.isSyncing)

                    Button(role: .destructive) {
                        Task {
                            guard let userId = auth.userId else { return }
                            await healthKit.disconnect(userId: userId)
                        }
                    } label: {
                        Text("Disconnect")
                    }
                    .buttonStyle(.bordered)
                }
            } else if healthKit.isAvailable {
                Button {
                    Task {
                        await healthKit.requestAuthorization()
                        if healthKit.isAuthorized, let userId = auth.userId {
                            await healthKit.syncWorkouts(userId: userId)
                        }
                    }
                } label: {
                    Text("Connect Apple Health")
                        .frame(maxWidth: .infinity)
                }
                .buttonStyle(.borderedProminent)
                .tint(.brand)
            } else {
                Text("HealthKit is not available on this device.")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
        }
        .glassCard(alignment: .leading)
    }

    // MARK: - Sign Out

    private var signOutSection: some View {
        Button(role: .destructive) {
            showSignOutConfirmation = true
        } label: {
            HStack {
                Image(systemName: "rectangle.portrait.and.arrow.right")
                Text("Sign Out")
            }
            .frame(maxWidth: .infinity)
            .padding(.vertical, Spacing.sm)
        }
        .buttonStyle(.bordered)
        .tint(.error)
    }

    // MARK: - Banners

    private func errorBanner(_ message: String) -> some View {
        Text(message)
            .font(.caption)
            .foregroundStyle(.white)
            .padding(Spacing.sm)
            .frame(maxWidth: .infinity)
            .background(Color.error, in: RoundedRectangle(cornerRadius: CornerRadius.sm))
    }

    private func successBanner(_ message: String) -> some View {
        Text(message)
            .font(.caption)
            .foregroundStyle(.white)
            .padding(Spacing.sm)
            .frame(maxWidth: .infinity)
            .background(Color.success, in: RoundedRectangle(cornerRadius: CornerRadius.sm))
    }

    // MARK: - Actions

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

        isSavingName = true
        let db = Firestore.firestore()
        try? await db.collection("user_settings").document(userId).setData([
            "displayName": trimmed,
        ], merge: true)
        isSavingName = false
        savedName = true
        Task {
            try? await Task.sleep(for: .seconds(2))
            savedName = false
        }
    }

    private func saveSteps() async {
        guard let steps = Int(stepsInput), let userId = auth.userId else { return }
        await stepsService.saveSteps(steps, userId: userId)
        withAnimation {
            showStepsSaved = stepsService.error == nil
        }
        if showStepsSaved {
            Task {
                try? await Task.sleep(for: .seconds(3))
                withAnimation { showStepsSaved = false }
            }
        }
    }
}

#Preview("HealthKit Connected") {
    SettingsView()
        .environment(AuthService.preview)
        .environment(StepsService.preview)
        .environment(HealthKitService.preview)
}

#Preview("Manual Steps") {
    SettingsView()
        .environment(AuthService.preview)
        .environment(StepsService.preview)
        .environment(HealthKitService.previewDisconnected)
}
