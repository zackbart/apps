import SwiftUI

struct OnboardingView: View {
    let isReplay: Bool

    @Environment(OnboardingService.self) private var onboardingService
    @Environment(AuthService.self) private var auth
    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var colorScheme

    @State private var currentPage = 0

    var body: some View {
        ZStack(alignment: .top) {
            VStack(spacing: 0) {
                TabView(selection: $currentPage) {
                    snapMealPage.tag(0)
                    trackDayPage.tag(1)
                    reviewHistoryPage.tag(2)
                }
                .tabViewStyle(.page(indexDisplayMode: .always))
                .tint(.brand)
                .animation(.smooth, value: currentPage)

                // Bottom button
                Button {
                    if currentPage < 2 {
                        withAnimation { currentPage += 1 }
                    } else {
                        handleComplete()
                    }
                } label: {
                    Text(currentPage < 2 ? "Next" : "Get Started")
                        .font(.body)
                        .fontWeight(.semibold)
                        .foregroundStyle(.white)
                        .frame(maxWidth: .infinity)
                        .frame(height: 52)
                        .background(.brand, in: RoundedRectangle(cornerRadius: CornerRadius.lg))
                }
                .buttonStyle(.plain)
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

    // MARK: - Helpers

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
}

#Preview("Dark Mode") {
    OnboardingView(isReplay: false)
        .environment(OnboardingService.previewFirstLaunch)
        .environment(AuthService.preview)
        .preferredColorScheme(.dark)
}

#Preview("Replay") {
    OnboardingView(isReplay: true)
        .environment(OnboardingService.preview)
        .environment(AuthService.preview)
}
