import SwiftUI

struct SettingsView: View {
    @Environment(AuthService.self) private var auth
    @Environment(StepsService.self) private var stepsService
    @Environment(HealthKitService.self) private var healthKit
    @Environment(MacroGoalsService.self) private var macroGoals
    @Environment(OnboardingService.self) private var onboardingService
    @Environment(\.dismiss) private var dismiss

    @State private var displayName = ""
    /// Freshness/single-flight guard for the display-name read.
    @State private var nameGate = RefreshGate()
    @State private var stepsInput = ""
    @State private var isSavingName = false
    @State private var savedName = false
    @State private var showStepsSaved = false
    @State private var showSignOutConfirmation = false
    @State private var showOnboardingReplay = false

    // Macro goal inputs
    @State private var goalMode: MacroGoalMode = .none
    @State private var proteinGoal = ""
    @State private var carbsGoal = ""
    @State private var fatGoal = ""
    @State private var proteinRatio = ""
    @State private var carbsRatio = ""
    @State private var fatRatio = ""
    @State private var isSavingMacros = false
    @State private var savedMacros = false

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: Spacing.lg) {
                    if let error = stepsService.error ?? healthKit.error {
                        errorBanner(error)
                    }

                    nameSection
                    budgetSection
                    macroGoalsSection
                    healthKitSection
                    aboutSection
                    signOutSection
                }
                .padding(Spacing.md)
            }
            .scrollDismissesKeyboard(.interactively)
            .navigationTitle("Settings")
            .task {
                guard let userId = auth.userId else { return }
                // All four reads are independent, and each service skips the request
                // when its cached value is still fresh.
                async let steps: Void = stepsService.loadSteps(userId: userId)
                async let goals: Void = macroGoals.loadGoals(userId: userId)
                async let name: Void = loadName()
                async let health: Void = refreshHealthSummary()
                _ = await (steps, goals, name, health)
                loadMacroGoalInputs()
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

    // MARK: - Macro Goals Section

    private var macroGoalsSection: some View {
        VStack(alignment: .leading, spacing: Spacing.sm) {
            Text("Macro Goals")
                .font(.headline)

            if savedMacros {
                successBanner("Goals saved!")
            }

            Picker("Mode", selection: $goalMode) {
                Text("None").tag(MacroGoalMode.none)
                Text("Ratios").tag(MacroGoalMode.ratios)
                Text("Grams").tag(MacroGoalMode.grams)
            }
            .pickerStyle(.segmented)

            switch goalMode {
            case .none:
                Text("Macro tracking is off. Select a mode above to set goals.")
                    .font(.caption)
                    .foregroundStyle(.secondary)

            case .grams:
                HStack(spacing: Spacing.sm) {
                    VStack(alignment: .leading, spacing: 4) {
                        HStack(spacing: 4) {
                            Image(systemName: "fish.fill")
                                .font(.caption2)
                                .foregroundStyle(.protein)
                            Text("Protein")
                                .font(.caption)
                                .foregroundStyle(.protein)
                        }
                        TextField("—", text: $proteinGoal)
                            .keyboardType(.numberPad)
                            .padding(Spacing.sm)
                            .background(.fill.tertiary, in: RoundedRectangle(cornerRadius: CornerRadius.sm))
                            .monospacedDigit()
                    }

                    VStack(alignment: .leading, spacing: 4) {
                        HStack(spacing: 4) {
                            Image(systemName: "leaf.fill")
                                .font(.caption2)
                                .foregroundStyle(.carbs)
                            Text("Carbs")
                                .font(.caption)
                                .foregroundStyle(.carbs)
                        }
                        TextField("—", text: $carbsGoal)
                            .keyboardType(.numberPad)
                            .padding(Spacing.sm)
                            .background(.fill.tertiary, in: RoundedRectangle(cornerRadius: CornerRadius.sm))
                            .monospacedDigit()
                    }

                    VStack(alignment: .leading, spacing: 4) {
                        HStack(spacing: 4) {
                            Image(systemName: "drop.fill")
                                .font(.caption2)
                                .foregroundStyle(.fat)
                            Text("Fat")
                                .font(.caption)
                                .foregroundStyle(.fat)
                        }
                        TextField("—", text: $fatGoal)
                            .keyboardType(.numberPad)
                            .padding(Spacing.sm)
                            .background(.fill.tertiary, in: RoundedRectangle(cornerRadius: CornerRadius.sm))
                            .monospacedDigit()
                    }
                }

                Text("Leave empty to skip tracking that macro. Goals are shown on the Today tab.")
                    .font(.caption)
                    .foregroundStyle(.secondary)

            case .ratios:
                HStack(spacing: Spacing.sm) {
                    VStack(alignment: .leading, spacing: 4) {
                        HStack(spacing: 4) {
                            Image(systemName: "fish.fill")
                                .font(.caption2)
                                .foregroundStyle(.protein)
                            Text("Protein")
                                .font(.caption)
                                .foregroundStyle(.protein)
                        }
                        HStack(spacing: 2) {
                            TextField("—", text: $proteinRatio)
                                .keyboardType(.numberPad)
                                .padding(Spacing.sm)
                                .background(.fill.tertiary, in: RoundedRectangle(cornerRadius: CornerRadius.sm))
                                .monospacedDigit()
                            Text("%")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        }
                    }

                    VStack(alignment: .leading, spacing: 4) {
                        HStack(spacing: 4) {
                            Image(systemName: "leaf.fill")
                                .font(.caption2)
                                .foregroundStyle(.carbs)
                            Text("Carbs")
                                .font(.caption)
                                .foregroundStyle(.carbs)
                        }
                        HStack(spacing: 2) {
                            TextField("—", text: $carbsRatio)
                                .keyboardType(.numberPad)
                                .padding(Spacing.sm)
                                .background(.fill.tertiary, in: RoundedRectangle(cornerRadius: CornerRadius.sm))
                                .monospacedDigit()
                            Text("%")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        }
                    }

                    VStack(alignment: .leading, spacing: 4) {
                        HStack(spacing: 4) {
                            Image(systemName: "drop.fill")
                                .font(.caption2)
                                .foregroundStyle(.fat)
                            Text("Fat")
                                .font(.caption)
                                .foregroundStyle(.fat)
                        }
                        HStack(spacing: 2) {
                            TextField("—", text: $fatRatio)
                                .keyboardType(.numberPad)
                                .padding(Spacing.sm)
                                .background(.fill.tertiary, in: RoundedRectangle(cornerRadius: CornerRadius.sm))
                                .monospacedDigit()
                            Text("%")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        }
                    }
                }

                let sum = (Int(proteinRatio) ?? 0) + (Int(carbsRatio) ?? 0) + (Int(fatRatio) ?? 0)
                Text("Sum: \(sum)% (should equal 100%)")
                    .font(.caption)
                    .foregroundStyle(sum == 100 ? Color.success : .secondary)
            }

            Button {
                Task { await saveMacroGoals() }
            } label: {
                if isSavingMacros {
                    ProgressView()
                } else {
                    Text("Save Goals")
                        .frame(maxWidth: .infinity)
                }
            }
            .buttonStyle(.borderedProminent)
            .tint(.brand)
            .disabled(isSavingMacros)
        }
        .glassCard(alignment: .leading)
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
                            await healthKit.syncDailyHealth(userId: userId, lastNDays: 14)
                            await healthKit.syncBodyMetrics(userId: userId, lastNDays: 30)
                            await healthKit.syncConnectionStatus(userId: userId)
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
                            await healthKit.syncConnectionStatus(userId: userId)
                            await healthKit.syncWorkouts(userId: userId)
                            await healthKit.syncDailyHealth(userId: userId, lastNDays: 30)
                            await healthKit.syncBodyMetrics(userId: userId, lastNDays: 90)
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

            healthKitReadList
        }
        .glassCard(alignment: .leading)
    }

    private var healthKitReadList: some View {
        DisclosureGroup {
            VStack(alignment: .leading, spacing: 4) {
                healthReadRow(icon: "flame.fill", color: .burn, text: "Active & resting energy")
                healthReadRow(icon: "figure.walk", color: .brand, text: "Steps, distance, flights")
                healthReadRow(icon: "timer", color: .brand, text: "Exercise minutes & stand hours")
                healthReadRow(icon: "figure.strengthtraining.traditional", color: .burn, text: "Workouts (with HR & elevation)")
                healthReadRow(icon: "scalemass.fill", color: .protein, text: "Weight, body fat, lean mass, height")
                healthReadRow(icon: "bed.double.fill", color: .carbs, text: "Sleep stages")
                healthReadRow(icon: "heart.fill", color: .error, text: "Resting heart rate, HRV, VO₂ max")
            }
            .padding(.top, Spacing.xs)
        } label: {
            Text("What we read from Health")
                .font(.caption)
                .foregroundStyle(.secondary)
        }
        .tint(.secondary)
    }

    private func healthReadRow(icon: String, color: Color, text: String) -> some View {
        HStack(spacing: Spacing.sm) {
            Image(systemName: icon)
                .font(.caption2)
                .foregroundStyle(color)
                .frame(width: 16)
            Text(text)
                .font(.caption)
                .foregroundStyle(.secondary)
        }
    }

    // MARK: - Sign Out

    private var aboutSection: some View {
        VStack(alignment: .leading, spacing: Spacing.sm) {
            Text("About")
                .font(.headline)

            Button {
                showOnboardingReplay = true
            } label: {
                HStack {
                    Image(systemName: "questionmark.circle")
                        .foregroundStyle(.brand)
                    Text("How Eater Works")
                        .foregroundStyle(.primary)
                    Spacer()
                    Image(systemName: "chevron.right")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
                .padding(Spacing.md)
                .background(.fill.tertiary, in: RoundedRectangle(cornerRadius: CornerRadius.md))
            }
            .buttonStyle(.plain)
        }
        .fullScreenCover(isPresented: $showOnboardingReplay) {
            OnboardingView(isReplay: true)
        }
    }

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

    private func refreshHealthSummary() async {
        guard healthKit.isAvailable else { return }
        await healthKit.refreshAuthorizationState()
        await healthKit.fetchTodaySummary()
    }

    private func loadName() async {
        guard auth.userId != nil else { return }
        // The name doesn't change behind our back, so a fetch inside the freshness
        // window is skipped — re-opening Settings costs nothing.
        await nameGate.perform { isCurrent in
            guard let settings = try? await APIClient.get("/settings", as: SettingsNameResponse.self) else {
                if isCurrent(), displayName.isEmpty { displayName = auth.displayName }
                return false
            }
            guard isCurrent() else { return false }
            displayName = settings.displayName ?? auth.displayName
            return true
        }
    }

    private func saveName() async {
        guard auth.userId != nil else { return }
        let trimmed = displayName.trimmingCharacters(in: .whitespaces)
        guard !trimmed.isEmpty else { return }

        isSavingName = true
        let _: SettingsNameResponse? = try? await APIClient.sendJSON(
            "/settings",
            method: "PATCH",
            body: ["displayName": trimmed],
            as: SettingsNameResponse.self
        )
        isSavingName = false
        savedName = true
        Task {
            try? await Task.sleep(for: .seconds(2))
            savedName = false
        }
    }

    private func loadMacroGoalInputs() {
        goalMode = macroGoals.goalMode
        if let p = macroGoals.proteinGoalG { proteinGoal = "\(p)" }
        if let c = macroGoals.carbsGoalG { carbsGoal = "\(c)" }
        if let f = macroGoals.fatGoalG { fatGoal = "\(f)" }
        if let p = macroGoals.proteinRatio { proteinRatio = "\(p)" }
        if let c = macroGoals.carbsRatio { carbsRatio = "\(c)" }
        if let f = macroGoals.fatRatio { fatRatio = "\(f)" }
    }

    private func saveMacroGoals() async {
        guard let userId = auth.userId else { return }
        isSavingMacros = true

        let protein = Int(proteinGoal)
        let carbs = Int(carbsGoal)
        let fat = Int(fatGoal)
        let pRatio = Int(proteinRatio)
        let cRatio = Int(carbsRatio)
        let fRatio = Int(fatRatio)

        await macroGoals.saveGoals(
            mode: goalMode,
            proteinG: goalMode == .grams ? protein : nil,
            carbsG: goalMode == .grams ? carbs : nil,
            fatG: goalMode == .grams ? fat : nil,
            proteinRatioVal: goalMode == .ratios ? pRatio : nil,
            carbsRatioVal: goalMode == .ratios ? cRatio : nil,
            fatRatioVal: goalMode == .ratios ? fRatio : nil,
            userId: userId
        )

        isSavingMacros = false
        withAnimation { savedMacros = true }
        Task {
            try? await Task.sleep(for: .seconds(3))
            withAnimation { savedMacros = false }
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

private struct SettingsNameResponse: Decodable {
    let displayName: String?
}

#Preview("HealthKit Connected") {
    SettingsView()
        .environment(AuthService.preview)
        .environment(StepsService.preview)
        .environment(HealthKitService.preview)
        .environment(MacroGoalsService.preview)
}

#Preview("Manual Steps") {
    SettingsView()
        .environment(AuthService.preview)
        .environment(StepsService.preview)
        .environment(HealthKitService.previewDisconnected)
        .environment(MacroGoalsService())
}
