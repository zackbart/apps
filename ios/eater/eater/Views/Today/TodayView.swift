import SwiftUI
import PhotosUI

struct TodayView: View {
    @Environment(AuthService.self) private var auth
    @Environment(MealService.self) private var mealService
    @Environment(BurnService.self) private var burnService
    @Environment(StepsService.self) private var stepsService
    @Environment(StravaService.self) private var stravaService
    @Environment(HealthKitService.self) private var healthKit

    @State private var description = ""
    @State private var selectedPhoto: PhotosPickerItem?
    @State private var imageData: Data?
    @State private var showingCamera = false
    @State private var showingImageSource = false

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 20) {
                    summaryCard
                    photoSection
                    descriptionSection
                    analyzeButton
                    if let result = mealService.latestResult {
                        MealResultCard(meal: result)
                    }
                }
                .padding()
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
        }
    }

    // MARK: - Summary Card

    @ViewBuilder
    private var summaryCard: some View {
        // Use HealthKit total calories (basal + active) as budget if available,
        // otherwise fall back to the manual steps-based estimate
        let healthBudget = healthKit.todayTotalCalories
        let stepsBudget = stepsService.totalBudget(activityCalories: burnService.todayActivityCalories)
        let budget = healthBudget > 0 ? healthBudget : stepsBudget
        let consumed = mealService.todayCalories
        let remaining = budget - consumed
        let hasBudget = budget > 0

        VStack(spacing: 12) {
            if hasBudget {
                Text("\(abs(remaining))")
                    .font(.system(size: 48, weight: .bold, design: .rounded))
                    .foregroundStyle(remaining > 10 ? .green : remaining < -10 ? .red : .secondary)

                Text(remaining > 10 ? "calories remaining" : remaining < -10 ? "calories over budget" : "calories — right on target")
                    .font(.body)
                    .foregroundStyle(.secondary)

                Text("\(consumed) eaten of \(budget) budget")
                    .font(.callout)
                    .foregroundStyle(.secondary)

                if healthBudget > 0 {
                    HStack(spacing: 12) {
                        Label("\(healthKit.todaySteps)", systemImage: "figure.walk")
                        Label("\(healthKit.todayActiveCalories) active", systemImage: "flame.fill")
                    }
                    .font(.caption)
                    .foregroundStyle(.secondary)
                }
            } else {
                Text("Connect Apple Health")
                    .font(.headline)
                    .foregroundStyle(.secondary)
                Text("to see your calorie budget")
                    .font(.callout)
                    .foregroundStyle(.tertiary)
            }

            if !mealService.todayMeals.isEmpty {
                MacroGrid(
                    calories: mealService.todayCalories,
                    protein: mealService.todayProtein,
                    carbs: mealService.todayCarbs,
                    fat: mealService.todayFat
                )
                .padding(.top, 4)
            }
        }
        .padding()
        .frame(maxWidth: .infinity)
        .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 16))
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
                    .clipShape(RoundedRectangle(cornerRadius: 12))

                Button {
                    self.imageData = nil
                    selectedPhoto = nil
                } label: {
                    Image(systemName: "xmark.circle.fill")
                        .font(.title2)
                        .symbolRenderingMode(.palette)
                        .foregroundStyle(.white, .black.opacity(0.6))
                }
                .padding(8)
            }
        } else {
            Button { showingImageSource = true } label: {
                VStack(spacing: 8) {
                    Image(systemName: "camera.fill")
                        .font(.title)
                    Text("Tap to snap a meal")
                        .font(.callout)
                    Text("or add from photo library")
                        .font(.caption)
                        .foregroundStyle(.tertiary)
                }
                .foregroundStyle(.secondary)
                .frame(maxWidth: .infinity)
                .frame(height: 140)
                .background(
                    RoundedRectangle(cornerRadius: 12)
                        .strokeBorder(style: StrokeStyle(lineWidth: 2, dash: [8]))
                        .foregroundStyle(.quaternary)
                )
            }
            .confirmationDialog("Add Photo", isPresented: $showingImageSource) {
                Button("Take Photo") { showingCamera = true }
                PhotosPicker(selection: $selectedPhoto, matching: .images) {
                    Text("Choose from Library")
                }
            }
            .fullScreenCover(isPresented: $showingCamera) {
                CameraView(imageData: $imageData)
            }
        }
    }

    // MARK: - Description

    private var descriptionSection: some View {
        TextField("Describe your meal...", text: $description, axis: .vertical)
            .lineLimit(2...4)
            .textFieldStyle(.roundedBorder)
    }

    // MARK: - Analyze Button

    @ViewBuilder
    private var analyzeButton: some View {
        if let error = mealService.error {
            Text(error)
                .font(.caption)
                .foregroundStyle(.red)
                .frame(maxWidth: .infinity, alignment: .leading)
        }

        Button {
            Task { await analyzeMeal() }
        } label: {
            Group {
                if mealService.isAnalyzing {
                    ProgressView()
                        .tint(.white)
                } else {
                    Text("Analyze Meal")
                        .fontWeight(.semibold)
                }
            }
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
                mealService.error = nil
            }
            .font(.callout)
            .foregroundStyle(.secondary)
        }
    }

    // MARK: - Actions

    private func analyzeMeal() async {
        guard let token = try? await auth.getIDToken() else { return }
        await mealService.analyzeMeal(
            imageData: imageData,
            mimeType: "image/jpeg",
            description: description,
            idToken: token
        )
        if mealService.latestResult != nil {
            imageData = nil
            selectedPhoto = nil
            description = ""
        }
    }

    private func onAppear() async {
        guard let userId = auth.userId else { return }
        mealService.listenToMeals(userId: userId)
        burnService.listenToBurns(userId: userId)
        stravaService.listenToConnection(userId: userId)
        await stepsService.loadSteps(userId: userId)

        // Fetch HealthKit data
        await healthKit.fetchTodaySummary()

        // Auto-sync Strava if stale
        if stravaService.isConnected && stravaService.shouldAutoSync() {
            if let token = try? await auth.getIDToken() {
                await stravaService.sync(idToken: token)
            }
        }
    }

    private func refresh() async {
        guard let userId = auth.userId else { return }
        await stepsService.loadSteps(userId: userId)
        await healthKit.fetchTodaySummary()
    }
}
