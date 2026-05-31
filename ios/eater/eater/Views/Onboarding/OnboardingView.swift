import SwiftUI

struct OnboardingView: View {
    let isReplay: Bool

    @Environment(OnboardingService.self) private var onboardingService
    @Environment(AuthService.self) private var auth
    @Environment(HealthKitService.self) private var healthKit
    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var colorScheme

    @State private var currentPage = 0
    @State private var healthConnected = false
    @State private var healthConnecting = false

    private let totalPages = 5

    var body: some View {
        ZStack(alignment: .top) {
            VStack(spacing: 0) {
                TabView(selection: $currentPage) {
                    snapMealPage.tag(0)
                    trackDayPage.tag(1)
                    reviewHistoryPage.tag(2)
                    crewPage.tag(3)
                    healthPage.tag(4)
                }
                .tabViewStyle(.page(indexDisplayMode: .always))
                .tint(.brand)
                .animation(.smooth, value: currentPage)

                // Bottom buttons
                VStack(spacing: Spacing.sm) {
                    if currentPage == totalPages - 1 && !healthConnected {
                        // Health page: show Connect button
                        Button {
                            connectHealth()
                        } label: {
                            HStack(spacing: Spacing.sm) {
                                if healthConnecting {
                                    ProgressView()
                                        .tint(.white)
                                } else {
                                    Image(systemName: "heart.fill")
                                    Text("Connect Apple Health")
                                }
                            }
                            .font(.body)
                            .fontWeight(.semibold)
                            .foregroundStyle(.white)
                            .frame(maxWidth: .infinity)
                            .frame(height: 52)
                            .background(.brand, in: RoundedRectangle(cornerRadius: CornerRadius.lg))
                        }
                        .buttonStyle(.plain)
                        .disabled(healthConnecting)

                        Button {
                            handleComplete()
                        } label: {
                            Text("Maybe Later")
                                .font(.body)
                                .fontWeight(.medium)
                                .foregroundStyle(.primary.opacity(0.5))
                                .frame(maxWidth: .infinity)
                                .frame(height: 44)
                        }
                        .buttonStyle(.plain)
                    } else {
                        Button {
                            if currentPage < totalPages - 1 {
                                withAnimation { currentPage += 1 }
                            } else {
                                handleComplete()
                            }
                        } label: {
                            Text(currentPage < totalPages - 1 ? "Next" : "Get Started")
                                .font(.body)
                                .fontWeight(.semibold)
                                .foregroundStyle(.white)
                                .frame(maxWidth: .infinity)
                                .frame(height: 52)
                                .background(.brand, in: RoundedRectangle(cornerRadius: CornerRadius.lg))
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(.horizontal, Spacing.xl)
                .padding(.bottom, Spacing.xl)
            }

            // Skip button
            HStack {
                Spacer()
                Button("Skip") {
                    handleComplete()
                }
                .font(.body)
                .foregroundStyle(.primary.opacity(0.5))
                .padding(.top, Spacing.md)
                .padding(.trailing, Spacing.xl)
            }
        }
        .background {
            Group {
                if colorScheme == .dark {
                    Color(.systemBackground).ignoresSafeArea()
                } else {
                    LinearGradient(
                        colors: [Color.warmCream, Color.warmSage],
                        startPoint: .topLeading,
                        endPoint: .bottomTrailing
                    )
                    .ignoresSafeArea()
                }
            }
        }
        .interactiveDismissDisabled(!isReplay)
    }

    // MARK: - Page 1: Snap Your Meal

    private var snapMealPage: some View {
        VStack(spacing: Spacing.lg) {
            Spacer()

            Text("Snap Your Meal")
                .font(.title.bold())
                .foregroundStyle(.primary)

            Text("Take a photo or describe what you ate.\nAI estimates your calories and macros.")
                .font(.body)
                .foregroundStyle(.primary.opacity(0.7))
                .multilineTextAlignment(.center)

            // Mock camera button (matches the real one in TodayView)
            VStack(spacing: Spacing.sm) {
                Image(systemName: "camera.fill")
                    .font(.system(size: 28))
                    .foregroundStyle(.brand)

                Text("Snap your meal")
                    .font(.callout)
                    .fontWeight(.semibold)
                    .foregroundStyle(.primary.opacity(0.7))
            }
            .frame(maxWidth: .infinity)
            .frame(height: 150)
            .background(.regularMaterial, in: RoundedRectangle(cornerRadius: CornerRadius.lg))
            .overlay(
                RoundedRectangle(cornerRadius: CornerRadius.lg)
                    .strokeBorder(Color.brand.opacity(0.15), style: StrokeStyle(lineWidth: 1.5, dash: [6, 4]))
            )
            .padding(.horizontal, Spacing.md)

            // Mock text input bar (matches the real composer bar)
            HStack(spacing: Spacing.sm) {
                Text("or just describe it...")
                    .font(.callout)
                    .foregroundStyle(.secondary)

                Spacer()

                Image(systemName: "arrow.up.circle.fill")
                    .font(.system(size: 32))
                    .symbolRenderingMode(.palette)
                    .foregroundStyle(.secondary.opacity(0.3), .secondary.opacity(0.15))
            }
            .padding(.leading, Spacing.md)
            .padding(.trailing, 10)
            .padding(.vertical, 10)
            .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 24))
            .overlay(
                RoundedRectangle(cornerRadius: 24)
                    .strokeBorder(.primary.opacity(0.06), lineWidth: 1)
            )
            .padding(.horizontal, Spacing.md)

            Spacer()
            Spacer()
        }
    }

    // MARK: - Page 2: Track Your Day

    private var trackDayPage: some View {
        VStack(spacing: Spacing.lg) {
            Spacer()

            Text("Track Your Day")
                .font(.title.bold())
                .foregroundStyle(.primary)

            Text("Watch your ring fill up and keep\nyour macros in check.")
                .font(.body)
                .foregroundStyle(.primary.opacity(0.7))
                .multilineTextAlignment(.center)

            CalorieRingView(consumed: 1240, budget: 2000)
                .padding(.top, Spacing.sm)

            MacroGrid(
                calories: 1240,
                protein: 86,
                carbs: 120,
                fat: 48,
                proteinGoal: 150,
                carbsGoal: 200,
                fatGoal: 70,
                goalMode: .grams
            )
            .padding(.horizontal, Spacing.xl)
            .allowsHitTesting(false)

            Spacer()
            Spacer()
        }
    }

    // MARK: - Page 3: Review Your History

    private var reviewHistoryPage: some View {
        VStack(spacing: Spacing.lg) {
            Spacer()

            Text("Review Your History")
                .font(.title.bold())
                .foregroundStyle(.primary)

            Text("Your nutrition builds over time.\nSpot trends and stay on track.")
                .font(.body)
                .foregroundStyle(.primary.opacity(0.7))
                .multilineTextAlignment(.center)

            // Show actual MealRow components (the history view style)
            VStack(spacing: Spacing.sm) {
                Text("Today")
                    .font(.headline)
                    .foregroundStyle(.primary)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, Spacing.xs)

                MealRow(meal: PreviewData.meals[0])
                    .background(.regularMaterial, in: RoundedRectangle(cornerRadius: CornerRadius.lg))

                MealRow(meal: PreviewData.meals[1])
                    .background(.regularMaterial, in: RoundedRectangle(cornerRadius: CornerRadius.lg))

                Text("Yesterday")
                    .font(.headline)
                    .foregroundStyle(.primary)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, Spacing.xs)
                    .padding(.top, Spacing.xs)

                MealRow(meal: PreviewData.meals[2])
                    .background(.regularMaterial, in: RoundedRectangle(cornerRadius: CornerRadius.lg))
            }
            .padding(.horizontal, Spacing.md)

            Spacer()
            Spacer()
        }
    }

    // MARK: - Page 4: Join Your Crew

    private var crewPage: some View {
        VStack(spacing: Spacing.lg) {
            Spacer()

            Image(systemName: "person.2.fill")
                .font(.system(size: 56))
                .foregroundStyle(.brand)

            Text("Join Your Crew")
                .font(.title.bold())
                .foregroundStyle(.primary)

            Text("See what your friends and family are\neating and training — and cheer\neach other on.")
                .font(.body)
                .foregroundStyle(.primary.opacity(0.7))
                .multilineTextAlignment(.center)

            // Mock crew avatar strip
            HStack(spacing: Spacing.lg) {
                ForEach(["Zack", "Mom", "Sarah", "Dad"], id: \.self) { name in
                    VStack(spacing: Spacing.xs) {
                        initialsCircle(name)
                        Text(name)
                            .font(.caption2)
                            .fontWeight(.medium)
                            .foregroundStyle(.primary.opacity(0.7))
                    }
                }
            }
            .padding(.top, Spacing.xs)

            // Mock feed card (matches the Crew tab's feed style)
            VStack(alignment: .leading, spacing: Spacing.sm) {
                HStack(spacing: Spacing.sm) {
                    initialsCircle("Mom", size: 32)
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Mom")
                            .font(.subheadline)
                            .fontWeight(.semibold)
                        Text("Lunch · 540 kcal")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                    Spacer()
                }

                HStack(spacing: 6) {
                    macroChip("P 38g", .protein)
                    macroChip("C 52g", .carbs)
                    macroChip("F 14g", .fat)
                    Spacer()
                    Text("🔥 3")
                        .font(.caption)
                        .padding(.horizontal, Spacing.sm)
                        .padding(.vertical, 4)
                        .background(.brand.opacity(0.12), in: Capsule())
                }
            }
            .padding(Spacing.md)
            .background(.regularMaterial, in: RoundedRectangle(cornerRadius: CornerRadius.lg))
            .padding(.horizontal, Spacing.md)
            .allowsHitTesting(false)

            Spacer()
            Spacer()
        }
    }

    private func initialsCircle(_ name: String, size: CGFloat = 48) -> some View {
        Text(String(name.prefix(1)))
            .font(.system(size: size * 0.4, weight: .semibold))
            .foregroundStyle(.brand)
            .frame(width: size, height: size)
            .background(.brand.opacity(0.15), in: Circle())
    }

    private func macroChip(_ text: String, _ color: Color) -> some View {
        Text(text)
            .font(.caption2)
            .fontWeight(.semibold)
            .foregroundStyle(color)
            .padding(.horizontal, Spacing.sm)
            .padding(.vertical, 3)
            .background(color.opacity(0.12), in: Capsule())
    }

    // MARK: - Page 5: Apple Health

    private var healthPage: some View {
        VStack(spacing: Spacing.lg) {
            Spacer()

            Image(systemName: "heart.circle.fill")
                .font(.system(size: 64))
                .foregroundStyle(.pink)

            Text("Stay in Sync")
                .font(.title.bold())
                .foregroundStyle(.primary)

            Text("Eater uses Apple Health to read your\nsteps, workouts, and active calories\nso your daily budget stays accurate.")
                .font(.body)
                .foregroundStyle(.primary.opacity(0.7))
                .multilineTextAlignment(.center)

            VStack(alignment: .leading, spacing: Spacing.md) {
                healthBullet(icon: "figure.walk", text: "Steps adjust your calorie budget")
                healthBullet(icon: "flame.fill", text: "Workouts add to your burn total")
                healthBullet(icon: "lock.shield", text: "We only read — never write your data")
            }
            .padding(.horizontal, Spacing.xl)
            .padding(.vertical, Spacing.lg)
            .background(.regularMaterial, in: RoundedRectangle(cornerRadius: CornerRadius.lg))
            .padding(.horizontal, Spacing.md)

            if healthConnected {
                HStack(spacing: Spacing.xs) {
                    Image(systemName: "checkmark.circle.fill")
                        .foregroundStyle(.brand)
                    Text("Connected")
                        .fontWeight(.semibold)
                        .foregroundStyle(.brand)
                }
                .font(.body)
                .transition(.scale.combined(with: .opacity))
            }

            Spacer()
            Spacer()
        }
    }

    private func healthBullet(icon: String, text: String) -> some View {
        HStack(spacing: Spacing.sm) {
            Image(systemName: icon)
                .font(.body)
                .foregroundStyle(.brand)
                .frame(width: 24)
            Text(text)
                .font(.callout)
                .foregroundStyle(.primary.opacity(0.8))
        }
    }

    // MARK: - Helpers

    private func connectHealth() {
        healthConnecting = true
        Task {
            await healthKit.requestAuthorization()
            // requestAuthorization() sets hasRequestedAccess synchronously,
            // but isAuthorized is updated in a fire-and-forget Task (probe query).
            // Use hasRequestedAccess as the gate since HealthKit never reveals
            // whether the user actually approved — we treat "prompted" as connected.
            if healthKit.hasRequestedAccess, let userId = auth.userId {
                await healthKit.fetchTodaySummary()
                await healthKit.syncWorkouts(userId: userId)
                await healthKit.syncConnectionStatus(userId: userId)
            }
            let connected = healthKit.hasRequestedAccess
            withAnimation {
                healthConnecting = false
                healthConnected = connected
            }
            if connected {
                // Brief delay so user sees the checkmark before advancing
                try? await Task.sleep(for: .seconds(1))
                handleComplete()
            }
        }
    }

    private func handleComplete() {
        if !isReplay {
            guard let userId = auth.userId else { return }
            Task {
                await onboardingService.markOnboardingComplete(userId: userId)
            }
        } else {
            dismiss()
        }
    }
}

#Preview("First Launch") {
    OnboardingView(isReplay: false)
        .environment(OnboardingService.previewFirstLaunch)
        .environment(AuthService.preview)
        .environment(HealthKitService())
}

#Preview("Dark Mode") {
    OnboardingView(isReplay: false)
        .environment(OnboardingService.previewFirstLaunch)
        .environment(AuthService.preview)
        .environment(HealthKitService())
        .preferredColorScheme(.dark)
}

#Preview("Replay") {
    OnboardingView(isReplay: true)
        .environment(OnboardingService.preview)
        .environment(AuthService.preview)
        .environment(HealthKitService())
}
