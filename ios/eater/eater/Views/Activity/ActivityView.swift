import SwiftUI

struct ActivityView: View {
    @Environment(AuthService.self) private var auth
    @Environment(StepsService.self) private var stepsService
    @Environment(StravaService.self) private var stravaService
    @Environment(BurnService.self) private var burnService
    @Environment(HealthKitService.self) private var healthKit

    @State private var stepsInput = ""
    @State private var showStepsSaved = false
    @State private var showSyncSuccess = false

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 16) {
                    if let error = stepsService.error ?? stravaService.error ?? healthKit.error {
                        errorBanner(error)
                    }
                    if showStepsSaved {
                        successBanner("Steps saved!")
                    }
                    if showSyncSuccess {
                        successBanner("Synced \(stravaService.syncedCount ?? 0) activities!")
                    }

                    stepsCard
                    stravaCard
                    healthKitCard
                    recentBurnsSection
                }
                .padding()
            }
            .navigationTitle("Activity")
            .task {
                guard let userId = auth.userId else { return }
                await stepsService.loadSteps(userId: userId)
                stravaService.listenToConnection(userId: userId)
                if healthKit.isAvailable {
                    healthKit.checkAuthorizationStatus()
                }
            }
        }
    }

    // MARK: - Banners

    private func errorBanner(_ message: String) -> some View {
        Text(message)
            .font(.caption)
            .foregroundStyle(.white)
            .padding(10)
            .frame(maxWidth: .infinity)
            .background(.red, in: RoundedRectangle(cornerRadius: 8))
    }

    private func successBanner(_ message: String) -> some View {
        Text(message)
            .font(.caption)
            .foregroundStyle(.white)
            .padding(10)
            .frame(maxWidth: .infinity)
            .background(.green, in: RoundedRectangle(cornerRadius: 8))
    }

    // MARK: - Steps Card

    private var stepsCard: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 10) {
                Image(systemName: "figure.walk")
                    .font(.title3)
                    .foregroundStyle(.burn)
                    .frame(width: 36, height: 36)
                    .background(.burn.opacity(0.15), in: Circle())

                VStack(alignment: .leading) {
                    Text("Daily Steps")
                        .font(.headline)
                    Text("Estimates total daily burn (BMR + activity) · applies to all days")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
            }

            HStack {
                TextField("Steps per day", text: $stepsInput)
                    .keyboardType(.numberPad)
                    .textFieldStyle(.roundedBorder)

                Button("Save") {
                    Task { await saveSteps() }
                }
                .buttonStyle(.borderedProminent)
                .tint(.brand)
                .disabled(stepsInput.isEmpty)
            }

            if stepsService.dailySteps > 0 {
                Text("Current: \(stepsService.dailySteps.formatted()) steps/day → \(stepsService.dailyStepCalories.formatted()) kcal/day")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
        }
        .padding()
        .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 16))
        .onAppear {
            if stepsService.dailySteps > 0 {
                stepsInput = "\(stepsService.dailySteps)"
            }
        }
    }

    // MARK: - Strava Card

    private var stravaCard: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 10) {
                Text("S")
                    .font(.title3)
                    .fontWeight(.heavy)
                    .foregroundStyle(Color(red: 0.99, green: 0.30, blue: 0.01))
                    .frame(width: 36, height: 36)
                    .background(Color(red: 0.99, green: 0.30, blue: 0.01).opacity(0.15), in: Circle())

                VStack(alignment: .leading) {
                    HStack {
                        Text("Strava")
                            .font(.headline)
                        if stravaService.isConnected {
                            Text("Connected")
                                .font(.caption2)
                                .fontWeight(.semibold)
                                .foregroundStyle(.green)
                                .padding(.horizontal, 6)
                                .padding(.vertical, 2)
                                .background(.green.opacity(0.15), in: Capsule())
                        }
                    }
                    Text("Sync activities and calorie burns")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
            }

            if stravaService.isConnected {
                if let lastSynced = stravaService.lastSyncedDisplay {
                    Text("Last synced \(lastSynced)")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }

                HStack(spacing: 8) {
                    Button {
                        Task {
                            guard let token = try? await auth.getIDToken() else { return }
                            await stravaService.sync(idToken: token)
                            showSyncSuccess = stravaService.error == nil
                        }
                    } label: {
                        Label("Sync Now", systemImage: "arrow.triangle.2.circlepath")
                    }
                    .buttonStyle(.borderedProminent)
                    .tint(.brand)
                    .disabled(stravaService.isSyncing)

                    Button(role: .destructive) {
                        Task {
                            guard let token = try? await auth.getIDToken() else { return }
                            await stravaService.disconnect(idToken: token)
                        }
                    } label: {
                        Text("Disconnect")
                    }
                    .buttonStyle(.bordered)
                }
            } else {
                Button {
                    Task {
                        guard let token = try? await auth.getIDToken() else { return }
                        await stravaService.connect(idToken: token)
                    }
                } label: {
                    Text(stravaService.isConnecting ? "Connecting..." : "Connect Strava")
                        .frame(maxWidth: .infinity)
                }
                .buttonStyle(.borderedProminent)
                .tint(.brand)
                .disabled(stravaService.isConnecting)
            }
        }
        .padding()
        .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 16))
    }

    // MARK: - HealthKit Card

    private var healthKitCard: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 10) {
                Image(systemName: "heart.fill")
                    .font(.title3)
                    .foregroundStyle(.red)
                    .frame(width: 36, height: 36)
                    .background(.red.opacity(0.15), in: Circle())

                VStack(alignment: .leading) {
                    HStack {
                        Text("Apple Health")
                            .font(.headline)
                        if healthKit.isAuthorized {
                            Text("Connected")
                                .font(.caption2)
                                .fontWeight(.semibold)
                                .foregroundStyle(.green)
                                .padding(.horizontal, 6)
                                .padding(.vertical, 2)
                                .background(.green.opacity(0.15), in: Capsule())
                        }
                    }
                    Text("Sync workouts and active calories")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
            }

            if healthKit.isDenied {
                Text("Health access was denied. Enable in Settings → Privacy → Health → Eater")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                Button("Open Settings") {
                    if let url = URL(string: UIApplication.openSettingsURLString) {
                        UIApplication.shared.open(url)
                    }
                }
                .buttonStyle(.borderedProminent)
                .tint(.brand)
            } else if healthKit.isAuthorized {
                HStack(spacing: 8) {
                    Button {
                        Task {
                            guard let userId = auth.userId else { return }
                            await healthKit.syncWorkouts(userId: userId)
                        }
                    } label: {
                        Label("Sync Now", systemImage: "arrow.triangle.2.circlepath")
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
                    Text("Connect Health")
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
        .padding()
        .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 16))
    }

    // MARK: - Recent Burns

    @ViewBuilder
    private var recentBurnsSection: some View {
        let recentBurns = Array(burnService.allBurns.prefix(10))
        if !recentBurns.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
                Text("Recent Burns")
                    .font(.headline)
                    .padding(.horizontal, 4)

                VStack(spacing: 0) {
                    ForEach(recentBurns) { burn in
                        BurnRow(burn: burn)
                        if burn.id != recentBurns.last?.id {
                            Divider()
                        }
                    }
                }
                .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 12))
            }
        }
    }

    // MARK: - Actions

    private func saveSteps() async {
        guard let steps = Int(stepsInput), let userId = auth.userId else { return }
        await stepsService.saveSteps(steps, userId: userId)
        showStepsSaved = stepsService.error == nil
        if showStepsSaved {
            Task {
                try? await Task.sleep(for: .seconds(3))
                showStepsSaved = false
            }
        }
    }
}
