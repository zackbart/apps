import SwiftUI
import PhotosUI

struct TodayView: View {
    @Environment(AuthService.self) private var auth
    @Environment(MealService.self) private var mealService
    @Environment(BurnService.self) private var burnService
    @Environment(StepsService.self) private var stepsService
    @Environment(HealthKitService.self) private var healthKit
    @Environment(BudgetService.self) private var budgetService

    @State private var description = ""
    @State private var selectedPhoto: PhotosPickerItem?
    @State private var imageData: Data?
    @State private var showingCamera = false
    @State private var showingImageSource = false
    @State private var showingPhotoPicker = false
    @FocusState private var isDescriptionFocused: Bool
    @State private var showingResult = false
    @State private var showingClarification = false
    @State private var pendingResultAfterClarification = false

    private var budget: Int {
        let healthBudget = healthKit.todayTotalCalories
        let stepsBudget = stepsService.totalBudget(activityCalories: burnService.todayActivityCalories)
        return healthBudget > 0 ? healthBudget : stepsBudget
    }

    var body: some View {
        NavigationStack {
            ScrollViewReader { proxy in
                ScrollView {
                    VStack(spacing: Spacing.md) {
                        summaryCard
                        analyzeSection
                            .animation(.smooth, value: mealService.isAnalyzing)
                        Color.clear.frame(height: 1).id("bottom")
                    }
                    .padding(Spacing.md)
                }
                .scrollDismissesKeyboard(.interactively)
                .onChange(of: isDescriptionFocused) { _, focused in
                    if focused {
                        DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
                            withAnimation { proxy.scrollTo("bottom") }
                        }
                    }
                }
            }
            .refreshable { await refresh() }
            .navigationTitle("Today")
            .task { await onAppear() }
            .onChange(of: selectedPhoto) { _, newValue in
                guard let newValue else { return }
                Task {
                    if let data = try? await newValue.loadTransferable(type: Data.self) {
                        imageData = data
                    }
                }
            }
            .alert("Delete Failed", isPresented: .init(
                get: { mealService.deleteError != nil },
                set: { if !$0 { mealService.deleteError = nil } }
            )) {
                Button("OK") { mealService.deleteError = nil }
            } message: {
                Text(mealService.deleteError ?? "")
            }
            .sheet(isPresented: $showingResult) {
                if let meal = mealService.latestResult {
                    MealResultSheet(meal: meal)
                }
            }
            .sheet(isPresented: $showingClarification, onDismiss: {
                if pendingResultAfterClarification {
                    pendingResultAfterClarification = false
                    showingResult = true
                }
            }) {
                if let analysis = mealService.latestAnalysis {
                    ClarificationSheet(
                        analysis: analysis,
                        onConfirm: { answers, mealType in
                            Task { await confirmMeal(answers: answers, mealType: mealType) }
                        },
                        isConfirming: mealService.isConfirming
                    )
                }
            }
        }
    }

    // MARK: - Summary Card

    @ViewBuilder
    private var summaryCard: some View {
        let consumed = mealService.todayCalories

        VStack(spacing: Spacing.md) {
            CalorieBarView(consumed: consumed, budget: budget)

            if !mealService.todayMeals.isEmpty {
                MacroGrid(
                    calories: mealService.todayCalories,
                    protein: mealService.todayProtein,
                    carbs: mealService.todayCarbs,
                    fat: mealService.todayFat
                )
                .padding(.top, Spacing.xs)
            }
        }
        .glassCard()
    }

    // MARK: - Analyze Section

    @ViewBuilder
    private var analyzeSection: some View {
        if mealService.isAnalyzing {
            AnalyzingOverlay()
                .transition(.opacity)
        } else {
            VStack(spacing: Spacing.md) {
                photoSection
                descriptionSection
                analyzeButton
            }
            .transition(.opacity)
        }
    }

    // MARK: - Photo Section

    @ViewBuilder
    private var photoSection: some View {
        if let imageData, let uiImage = UIImage(data: imageData) {
            ZStack(alignment: .topTrailing) {
                Image(uiImage: uiImage)
                    .resizable()
                    .scaledToFill()
                    .frame(height: 200)
                    .clipShape(RoundedRectangle(cornerRadius: CornerRadius.md))

                Button {
                    self.imageData = nil
                    selectedPhoto = nil
                } label: {
                    Image(systemName: "xmark.circle.fill")
                        .font(.title2)
                        .symbolRenderingMode(.palette)
                        .foregroundStyle(.white, .black.opacity(0.6))
                }
                .padding(Spacing.sm)
            }
        } else if selectedPhoto != nil {
            // Photo selected but data not loaded yet
            RoundedRectangle(cornerRadius: CornerRadius.md)
                .fill(.quaternary.opacity(0.5))
                .frame(height: 200)
                .overlay {
                    ProgressView()
                        .tint(.secondary)
                }
        } else {
            Button { showingImageSource = true } label: {
                VStack(spacing: Spacing.sm) {
                    Image(systemName: "camera.fill")
                        .font(.title2)
                        .foregroundStyle(.brand.opacity(0.6))
                    Text("Tap to snap a meal")
                        .font(.callout)
                        .fontWeight(.medium)
                        .foregroundStyle(.primary.opacity(0.5))
                    Text("or add from photo library")
                        .font(.caption)
                        .foregroundStyle(.primary.opacity(0.3))
                }
                .frame(maxWidth: .infinity)
                .frame(height: 140)
                .background(.fill.quaternary, in: RoundedRectangle(cornerRadius: CornerRadius.md))
                .overlay(
                    RoundedRectangle(cornerRadius: CornerRadius.md)
                        .strokeBorder(style: StrokeStyle(lineWidth: 1.5, dash: [8]))
                        .foregroundStyle(.primary.opacity(0.12))
                )
            }
            .confirmationDialog("Add Photo", isPresented: $showingImageSource) {
                Button("Take Photo") { showingCamera = true }
                Button("Choose from Library") { showingPhotoPicker = true }
            }
            .fullScreenCover(isPresented: $showingCamera) {
                CameraView(imageData: $imageData)
            }
            .photosPicker(isPresented: $showingPhotoPicker, selection: $selectedPhoto, matching: .images)
        }
    }

    // MARK: - Description

    private var descriptionSection: some View {
        TextField("Describe your meal...", text: $description, axis: .vertical)
            .lineLimit(2...4)
            .focused($isDescriptionFocused)
            .padding(Spacing.md)
            .background(.fill.tertiary, in: RoundedRectangle(cornerRadius: CornerRadius.md))
    }

    // MARK: - Analyze Button

    @ViewBuilder
    private var analyzeButton: some View {
        if let error = mealService.error {
            Text(error)
                .font(.caption)
                .foregroundStyle(.error)
                .frame(maxWidth: .infinity, alignment: .leading)
        }

        Button {
            Task { await analyzeMeal() }
        } label: {
            Text("Analyze Meal")
                .fontWeight(.semibold)
            .frame(maxWidth: .infinity)
            .frame(height: 44)
        }
        .buttonStyle(.borderedProminent)
        .tint(.brand)
        .disabled(mealService.isAnalyzing || (imageData == nil && description.trimmingCharacters(in: .whitespaces).isEmpty))

        if imageData != nil || !description.isEmpty {
            Button("Reset", systemImage: "arrow.counterclockwise") {
                imageData = nil
                selectedPhoto = nil
                description = ""
                mealService.latestResult = nil
                mealService.latestAnalysis = nil
                mealService.error = nil
            }
            .font(.callout)
            .foregroundStyle(.secondary)
        }
    }

    // MARK: - Actions

    private func detectMimeType(_ data: Data?) -> String {
        guard let data, data.count >= 4 else { return "image/jpeg" }
        let bytes = [UInt8](data.prefix(4))
        if bytes[0] == 0x89, bytes[1] == 0x50, bytes[2] == 0x4E, bytes[3] == 0x47 {
            return "image/png"
        }
        if bytes[0] == 0x47, bytes[1] == 0x49, bytes[2] == 0x46 {
            return "image/gif"
        }
        if bytes[0] == 0x52, bytes[1] == 0x49, bytes[2] == 0x46, bytes[3] == 0x46 {
            return "image/webp"
        }
        return "image/jpeg"
    }

    private func analyzeMeal() async {
        guard let token = try? await auth.getIDToken() else { return }
        let mime = detectMimeType(imageData)
        await mealService.analyzeMeal(
            imageData: imageData,
            mimeType: mime,
            description: description,
            idToken: token
        )
        if mealService.latestResult != nil {
            // High confidence — auto-saved
            clearInputs()
            UINotificationFeedbackGenerator().notificationOccurred(.success)
            showingResult = true
        } else if mealService.latestAnalysis != nil {
            // Needs clarification
            UIImpactFeedbackGenerator(style: .medium).impactOccurred()
            showingClarification = true
        }
    }

    private func confirmMeal(answers: [String: String], mealType: String?) async {
        guard let token = try? await auth.getIDToken(),
              let analysis = mealService.latestAnalysis else { return }
        let mime = detectMimeType(imageData)
        await mealService.confirmMeal(
            imageData: imageData,
            mimeType: mime,
            description: description,
            analysis: analysis,
            answers: answers,
            mealType: mealType,
            idToken: token
        )
        if mealService.latestResult != nil {
            clearInputs()
            UINotificationFeedbackGenerator().notificationOccurred(.success)
            pendingResultAfterClarification = true
            showingClarification = false
        }
    }

    private func clearInputs() {
        imageData = nil
        selectedPhoto = nil
        description = ""
    }

    private func onAppear() async {
        guard let userId = auth.userId else { return }
        await stepsService.loadSteps(userId: userId)
        await healthKit.fetchTodaySummary()

        // Save today's budget snapshot and sync HealthKit status
        await budgetService.saveTodayBudget(budget, userId: userId)
        await healthKit.syncConnectionStatus(userId: userId)
    }

    private func refresh() async {
        guard let userId = auth.userId else { return }
        await stepsService.loadSteps(userId: userId)
        await healthKit.fetchTodaySummary()
        await budgetService.saveTodayBudget(budget, userId: userId)
    }
}

#Preview {
    TodayView()
        .previewEnvironment()
}
