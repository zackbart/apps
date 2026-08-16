import SwiftUI
import PhotosUI
import UIKit

struct TodayView: View {
    @Environment(AuthService.self) private var auth
    @Environment(MealService.self) private var mealService
    @Environment(BurnService.self) private var burnService
    @Environment(StepsService.self) private var stepsService
    @Environment(HealthKitService.self) private var healthKit
    @Environment(BudgetService.self) private var budgetService
    @Environment(MacroGoalsService.self) private var macroGoals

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
    @State private var showRelogSuccess = false
    @State private var showFrequentMeals = false

    private var budget: Int {
        let healthBudget = healthKit.todayTotalCalories
        let stepsBudget = stepsService.totalBudget(activityCalories: burnService.todayActivityCalories)
        return healthBudget > 0 ? healthBudget : stepsBudget
    }

    private var greeting: String {
        let hour = Calendar.current.component(.hour, from: Date())
        switch hour {
        case 5..<12: return "Good morning"
        case 12..<17: return "Good afternoon"
        case 17..<22: return "Good evening"
        default: return "Late night snack?"
        }
    }

    private var effectiveProteinGoal: Int? {
        switch macroGoals.goalMode {
        case .grams: return macroGoals.proteinGoalG
        case .ratios: return macroGoals.computedGramGoals(budget: budget)?.protein
        case .none: return nil
        }
    }

    private var effectiveCarbsGoal: Int? {
        switch macroGoals.goalMode {
        case .grams: return macroGoals.carbsGoalG
        case .ratios: return macroGoals.computedGramGoals(budget: budget)?.carbs
        case .none: return nil
        }
    }

    private var effectiveFatGoal: Int? {
        switch macroGoals.goalMode {
        case .grams: return macroGoals.fatGoalG
        case .ratios: return macroGoals.computedGramGoals(budget: budget)?.fat
        case .none: return nil
        }
    }

    var body: some View {
        NavigationStack {
            ScrollViewReader { proxy in
                ScrollView {
                    VStack(spacing: Spacing.md) {
                        // Greeting
                        Text(greeting)
                            .font(.title3)
                            .fontWeight(.bold)
                            .foregroundStyle(.primary)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(.horizontal, Spacing.xs)
                            .staggerIn(index: 0)

                        summaryCard
                            .staggerIn(index: 1)

                        analyzeSection
                            .animation(.smooth, value: mealService.isAnalyzing)
                            .staggerIn(index: 2)

                        recentMealsStrip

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
                    // Only the encoded bytes touch the main actor; decode/resize/encode
                    // run detached (see ImageUtils).
                    guard let data = try? await newValue.loadTransferable(type: Data.self) else { return }
                    imageData = await ImageUtils.prepareForAnalysis(data)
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
            .overlay {
                if showRelogSuccess {
                    VStack {
                        Spacer()
                        HStack(spacing: Spacing.sm) {
                            Image(systemName: "checkmark.circle.fill")
                                .foregroundStyle(.success)
                            Text("Logged")
                                .fontWeight(.semibold)
                        }
                        .font(.callout)
                        .padding(.horizontal, Spacing.lg)
                        .padding(.vertical, Spacing.sm)
                        .background(.ultraThinMaterial, in: Capsule())
                        .padding(.bottom, Spacing.xl)
                    }
                    .transition(.move(edge: .bottom).combined(with: .opacity))
                }
            }
            .sheet(isPresented: $showingClarification, onDismiss: {
                if pendingResultAfterClarification {
                    pendingResultAfterClarification = false
                    showingResult = true
                } else if let draftId = mealService.latestDraft?.draftId {
                    // Cancelled out of clarification — drop the server-side draft.
                    discardDraft(draftId)
                }
            }) {
                if let draft = mealService.latestDraft {
                    ClarificationSheet(
                        draft: draft,
                        onSubmit: { answers, mealType in
                            Task { await resolveDraft(draft: draft, answers: answers, mealType: mealType) }
                        },
                        isConfirming: mealService.isConfirming,
                        error: mealService.error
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
                    fat: mealService.todayFat,
                    proteinGoal: effectiveProteinGoal,
                    carbsGoal: effectiveCarbsGoal,
                    fatGoal: effectiveFatGoal,
                    proteinRatio: macroGoals.proteinRatio,
                    carbsRatio: macroGoals.carbsRatio,
                    fatRatio: macroGoals.fatRatio,
                    goalMode: macroGoals.goalMode
                )
                .padding(.top, Spacing.xs)
            }
        }
        .glassCard()
    }

    // MARK: - Analyze Section

    private var hasInput: Bool {
        imageData != nil || !description.trimmingCharacters(in: .whitespaces).isEmpty
    }

    @ViewBuilder
    private var analyzeSection: some View {
        if mealService.isAnalyzing {
            AnalyzingOverlay()
                .transition(.opacity)
        } else {
            VStack(spacing: Spacing.md) {
                // Photo area
                photoSection

                // Composer bar: text field with send button
                HStack(spacing: Spacing.sm) {
                    TextField("or just describe it...", text: $description, axis: .vertical)
                        .lineLimit(1...3)
                        .font(.callout)
                        .focused($isDescriptionFocused)

                    Button {
                        Task { await analyzeMeal() }
                    } label: {
                        Image(systemName: "arrow.up.circle.fill")
                            .font(.system(size: 32))
                            .symbolRenderingMode(.palette)
                            .foregroundStyle(
                                hasInput ? .white : .secondary.opacity(0.3),
                                hasInput ? Color.brand : .secondary.opacity(0.15)
                            )
                    }
                    .disabled(mealService.isAnalyzing || !hasInput)
                    .animation(.smooth(duration: 0.25), value: hasInput)
                }
                .padding(.leading, Spacing.md)
                .padding(.trailing, 10)
                .padding(.vertical, 10)
                .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 24))
                .overlay(
                    RoundedRectangle(cornerRadius: 24)
                        .strokeBorder(.primary.opacity(0.06), lineWidth: 1)
                )

                if let error = mealService.error {
                    Text(error)
                        .font(.caption)
                        .foregroundStyle(.error)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }

                if hasInput {
                    Button {
                        imageData = nil
                        selectedPhoto = nil
                        description = ""
                        mealService.latestResult = nil
                        mealService.latestDraft = nil
                        mealService.error = nil
                    } label: {
                        Label("Clear", systemImage: "xmark")
                            .font(.caption)
                            .fontWeight(.medium)
                            .foregroundStyle(.secondary)
                    }
                }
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
                    .frame(maxWidth: .infinity)
                    .frame(height: 220)
                    .clipShape(RoundedRectangle(cornerRadius: CornerRadius.lg))

                Button {
                    self.imageData = nil
                    selectedPhoto = nil
                } label: {
                    Image(systemName: "xmark.circle.fill")
                        .font(.title2)
                        .symbolRenderingMode(.palette)
                        .foregroundStyle(.white, .black.opacity(0.5))
                }
                .padding(Spacing.sm)
            }
        } else if selectedPhoto != nil {
            RoundedRectangle(cornerRadius: CornerRadius.lg)
                .fill(.ultraThinMaterial)
                .frame(height: 220)
                .overlay {
                    ProgressView()
                        .tint(.brand)
                }
        } else {
            Button { showingImageSource = true } label: {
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
            }
            .confirmationDialog("Add Photo", isPresented: $showingImageSource) {
                if UIImagePickerController.isSourceTypeAvailable(.camera) {
                    Button("Take Photo") { showingCamera = true }
                }
                Button("Choose from Library") { showingPhotoPicker = true }
            }
            .fullScreenCover(isPresented: $showingCamera) {
                CameraView(imageData: $imageData)
            }
            .photosPicker(isPresented: $showingPhotoPicker, selection: $selectedPhoto, matching: .images)
        }
    }

    // MARK: - Frequent Meals Dropdown

    @ViewBuilder
    private var recentMealsStrip: some View {
        let frequent = mealService.frequentMeals
        if !frequent.isEmpty && !mealService.isAnalyzing {
            VStack(spacing: 0) {
                Button {
                    withAnimation(.snappy(duration: 0.25)) {
                        showFrequentMeals.toggle()
                    }
                } label: {
                    HStack {
                        Image(systemName: "arrow.clockwise")
                            .font(.subheadline)
                            .foregroundStyle(.brand)
                        Text("Log again")
                            .font(.body)
                            .fontWeight(.medium)
                            .foregroundStyle(.primary)
                        Spacer()
                        Image(systemName: "chevron.down")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                            .rotationEffect(.degrees(showFrequentMeals ? -180 : 0))
                    }
                    .padding(.horizontal, Spacing.md)
                    .padding(.vertical, Spacing.md)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)

                if showFrequentMeals {
                    VStack(spacing: 0) {
                        ForEach(frequent) { meal in
                            // A second tap would log a second copy, so the row goes
                            // inert until its request comes back.
                            let isRelogging = meal.id.map { mealService.isRelogging($0) } ?? false
                            Button {
                                Task { await relogMeal(meal) }
                            } label: {
                                HStack {
                                    Text(meal.name)
                                        .font(.body)
                                        .foregroundStyle(.primary)
                                        .lineLimit(1)
                                    Spacer()
                                    if isRelogging {
                                        ProgressView()
                                            .tint(.brand)
                                    } else {
                                        Text("\(meal.calories) kcal")
                                            .font(.subheadline)
                                            .fontWeight(.semibold)
                                            .foregroundStyle(.brand)
                                    }
                                }
                                .padding(.horizontal, Spacing.md)
                                .padding(.vertical, Spacing.md)
                                .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                            .disabled(isRelogging)
                            .opacity(isRelogging ? 0.6 : 1)

                            if meal.id != frequent.last?.id {
                                Divider()
                                    .padding(.horizontal, Spacing.md)
                            }
                        }
                    }
                    .transition(.opacity.combined(with: .move(edge: .top)))
                }
            }
            .background(.regularMaterial, in: RoundedRectangle(cornerRadius: CornerRadius.md))
            .overlay(
                RoundedRectangle(cornerRadius: CornerRadius.md)
                    .strokeBorder(.primary.opacity(0.06), lineWidth: 1)
            )
            .staggerIn(index: 3)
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
        let mime = detectMimeType(imageData)
        await mealService.createDraft(
            imageData: imageData,
            mimeType: mime,
            description: description
        )
        if mealService.latestResult != nil {
            clearInputs()
            UINotificationFeedbackGenerator().notificationOccurred(.success)
            showingResult = true
        } else if mealService.latestDraft != nil {
            // The draft holds the analysis server-side and clarification never re-uploads
            // the photo, so nothing needs the multi-megabyte buffer any more. Release it
            // now rather than pinning it for as long as the sheet is open.
            imageData = nil
            selectedPhoto = nil
            UIImpactFeedbackGenerator(style: .medium).impactOccurred()
            showingClarification = true
        }
    }

    /// Resolve the draft server-side. Changed answers refine the estimate; none means
    /// the model's assumptions are accepted as-is. The photo is not re-sent — the server
    /// refines from the analysis it already stored on the draft.
    private func resolveDraft(draft: MealDraftResponse, answers: [String: String], mealType: String?) async {
        guard let draftId = draft.draftId else {
            // Nothing to resolve against — say so rather than leaving a dead button.
            mealService.error = "Something went wrong. Please try again."
            return
        }
        switch await mealService.resolveDraft(draftId: draftId, answers: answers, mealType: mealType) {
        case .saved:
            clearInputs()
            UINotificationFeedbackGenerator().notificationOccurred(.success)
            pendingResultAfterClarification = true
            showingClarification = false
        case .unavailable:
            // The draft is gone and nothing came of it. Close — there's nothing to
            // resolve any more — but keep the photo and text so the user can just send
            // again; the reason is left on screen underneath.
            showingClarification = false
        case .failed:
            break // the sheet renders mealService.error
        }
    }

    private func discardDraft(_ draftId: String) {
        Task { await mealService.discardDraft(draftId: draftId) }
    }

    private func clearInputs() {
        imageData = nil
        selectedPhoto = nil
        description = ""
    }

    private func relogMeal(_ meal: Meal) async {
        guard let mealId = meal.id else { return }
        let success = await mealService.relogMeal(mealId: mealId)
        if success {
            UINotificationFeedbackGenerator().notificationOccurred(.success)
            withAnimation { showRelogSuccess = true }
            try? await Task.sleep(for: .seconds(1.5))
            withAnimation { showRelogSuccess = false }
        }
    }

    private func onAppear() async {
        guard let userId = auth.userId else { return }
        await healthKit.refreshAuthorizationState()
        // Cached values inside their freshness window are reused, so re-entering the
        // tab costs nothing.
        await loadData(userId: userId, force: false)
        await healthKit.syncConnectionStatus(userId: userId)
    }

    /// Pull-to-refresh — the user asked for current numbers, so bypass the caches.
    private func refresh() async {
        guard let userId = auth.userId else { return }
        await loadData(userId: userId, force: true)
    }

    private func loadData(userId: String, force: Bool) async {
        async let stepsLoad: () = stepsService.loadSteps(userId: userId, force: force)
        async let goalsLoad: () = macroGoals.loadGoals(userId: userId, force: force)
        async let healthLoad: () = healthKit.fetchTodaySummary()
        async let mealsLoad: () = mealService.refreshMeals(force: force)
        async let burnsLoad: () = burnService.refresh(force: force)
        async let budgetsLoad: () = budgetService.refresh(force: force)
        _ = await (stepsLoad, goalsLoad, healthLoad, mealsLoad, burnsLoad, budgetsLoad)

        await budgetService.saveTodayBudget(budget, userId: userId)
    }
}

#Preview {
    TodayView()
        .previewEnvironment()
}
