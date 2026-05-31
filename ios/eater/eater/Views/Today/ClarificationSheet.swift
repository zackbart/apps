import SwiftUI

struct ClarificationSheet: View {
    let analysis: AnalysisResult
    /// Dry-run: given the user's changed answers, recompute the estimate WITHOUT saving.
    /// Returns the refined analysis to display on the review step, or nil on failure.
    let onPreview: ([String: String], String?) async -> AnalysisResult?
    /// Commit the reviewed analysis verbatim (the exact values shown).
    let onConfirm: (AnalysisResult, String?) -> Void
    let isConfirming: Bool

    @Environment(\.dismiss) private var dismiss
    @State private var answers: [String: String] = [:]
    @State private var customInputs: [String: String] = [:]
    @State private var showingCustom: Set<String> = []
    @State private var mealType: String?
    @State private var currentStep = 0

    /// The analysis shown on the review step — the values that WILL be saved.
    /// Populated by the dry-run preview (or the original analysis when nothing changed).
    @State private var reviewAnalysis: AnalysisResult?
    /// The reviewKey that produced `reviewAnalysis`. Only render/save it when this still
    /// matches the current reviewKey, so a stale preview can never be shown or committed.
    @State private var reviewAnalysisKey: String?
    @State private var isPreviewing = false
    @State private var previewFailed = false

    private static let mealTypes = ["breakfast", "lunch", "dinner", "snack"]

    private static func suggestMealType() -> String? {
        let hour = Calendar.current.component(.hour, from: Date())
        switch hour {
        case 5..<11: return "breakfast"
        case 11..<14: return "lunch"
        case 17..<21: return "dinner"
        default: return "snack"
        }
    }

    /// Total steps: questions + meal type + review
    private var totalSteps: Int {
        analysis.questions.count + 2
    }

    private var isOnQuestion: Bool {
        currentStep < analysis.questions.count
    }

    private var isOnMealType: Bool {
        currentStep == analysis.questions.count
    }

    private var isOnReview: Bool {
        currentStep == analysis.questions.count + 1
    }

    private var progress: CGFloat {
        CGFloat(currentStep + 1) / CGFloat(totalSteps)
    }

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                // Progress bar
                GeometryReader { geo in
                    Capsule()
                        .fill(Color(.systemGray5))
                        .frame(height: 4)
                        .overlay(alignment: .leading) {
                            Capsule()
                                .fill(Color.brand)
                                .frame(width: geo.size.width * progress, height: 4)
                                .animation(.smooth(duration: 0.3), value: progress)
                        }
                }
                .frame(height: 4)
                .padding(.horizontal, Spacing.lg)
                .padding(.top, Spacing.sm)

                // Step content
                TabView(selection: $currentStep) {
                    // Question steps
                    ForEach(Array(analysis.questions.enumerated()), id: \.element.id) { index, question in
                        questionStep(question: question, index: index)
                            .tag(index)
                    }

                    // Meal type step
                    mealTypeStep
                        .tag(analysis.questions.count)

                    // Review step
                    reviewStep
                        .tag(analysis.questions.count + 1)
                }
                .tabViewStyle(.page(indexDisplayMode: .never))
                .animation(.smooth(duration: 0.3), value: currentStep)
            }
            .navigationTitle(stepTitle)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    if currentStep > 0 {
                        Button {
                            withAnimation { currentStep -= 1 }
                        } label: {
                            Image(systemName: "chevron.left")
                                .fontWeight(.semibold)
                        }
                    } else {
                        Button("Cancel") { dismiss() }
                    }
                }

                ToolbarItem(placement: .principal) {
                    Text(stepTitle)
                        .font(.headline)
                        .contentTransition(.numericText())
                }
            }
        }
        .presentationDetents([.large])
        .interactiveDismissDisabled(isConfirming)
        .onAppear {
            // Don't pre-select answers — let users make an active choice
            // Assumed values are still sent if the user skips
            mealType = Self.suggestMealType()
            // Skip questions if none
            if analysis.questions.isEmpty {
                currentStep = analysis.questions.count // meal type step
            }
        }
    }

    private var stepTitle: String {
        if isOnQuestion {
            return "Question \(currentStep + 1) of \(analysis.questions.count)"
        } else if isOnMealType {
            return "Meal Type"
        } else {
            return "Review"
        }
    }

    // MARK: - Question Step

    private func questionStep(question: ClarificationQuestion, index: Int) -> some View {
        ScrollView {
            VStack(spacing: Spacing.lg) {
                // Related item context
                if let itemIndex = question.itemIndex,
                   itemIndex < analysis.items.count {
                    let item = analysis.items[itemIndex]
                    HStack(spacing: Spacing.sm) {
                        Image(systemName: "fork.knife")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                        Text(item.name)
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                    .padding(.horizontal, Spacing.md)
                    .padding(.vertical, Spacing.sm)
                    .background(.fill.quaternary, in: Capsule())
                }

                // Question text
                Text(question.question)
                    .font(.title3)
                    .fontWeight(.semibold)
                    .multilineTextAlignment(.center)
                    .frame(maxWidth: .infinity)

                // Option pills — no pre-selection, user picks actively
                let selectedAnswer = answers[question.id]
                let isCustom = showingCustom.contains(question.id)

                VStack(spacing: Spacing.sm) {
                    ForEach(question.options, id: \.self) { option in
                        Button {
                            answers[question.id] = option
                            showingCustom.remove(question.id)
                            autoAdvance()
                        } label: {
                            Text(option)
                                .font(.body)
                                .fontWeight(.medium)
                                .frame(maxWidth: .infinity)
                                .padding(.vertical, Spacing.md)
                                .background(
                                    selectedAnswer == option && !isCustom
                                        ? AnyShapeStyle(.brand)
                                        : AnyShapeStyle(.fill.quaternary)
                                )
                                .foregroundStyle(
                                    selectedAnswer == option && !isCustom
                                        ? .white
                                        : .primary
                                )
                                .clipShape(RoundedRectangle(cornerRadius: CornerRadius.md))
                        }
                        .buttonStyle(.plain)
                    }

                    Button {
                        if showingCustom.contains(question.id) {
                            showingCustom.remove(question.id)
                        } else {
                            showingCustom.insert(question.id)
                            if let custom = customInputs[question.id], !custom.isEmpty {
                                answers[question.id] = custom
                            }
                        }
                    } label: {
                        Text("Other...")
                            .font(.body)
                            .fontWeight(.medium)
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, Spacing.md)
                            .background(
                                isCustom
                                    ? AnyShapeStyle(.brand)
                                    : AnyShapeStyle(.fill.quaternary)
                            )
                            .foregroundStyle(isCustom ? .white : .primary)
                            .clipShape(RoundedRectangle(cornerRadius: CornerRadius.md))
                    }
                    .buttonStyle(.plain)

                    if isCustom {
                        HStack(spacing: Spacing.sm) {
                            TextField("Type your answer...", text: Binding(
                                get: { customInputs[question.id] ?? "" },
                                set: { newValue in
                                    customInputs[question.id] = newValue
                                    answers[question.id] = newValue
                                }
                            ))
                            .textFieldStyle(.roundedBorder)
                            .font(.body)

                            Button {
                                autoAdvance()
                            } label: {
                                Image(systemName: "arrow.right.circle.fill")
                                    .font(.title2)
                                    .foregroundStyle(.brand)
                            }
                        }
                    }
                }

                // Skip button
                Button {
                    advanceStep()
                } label: {
                    Text("Skip")
                        .font(.callout)
                        .foregroundStyle(.secondary)
                }
                .padding(.top, Spacing.sm)
            }
            .padding(Spacing.lg)
            .padding(.top, Spacing.md)
        }
    }

    // MARK: - Meal Type Step

    private var mealTypeStep: some View {
        ScrollView {
            VStack(spacing: Spacing.lg) {
                Text("What type of meal is this?")
                    .font(.title3)
                    .fontWeight(.semibold)
                    .multilineTextAlignment(.center)
                    .frame(maxWidth: .infinity)

                VStack(spacing: Spacing.sm) {
                    ForEach(Self.mealTypes, id: \.self) { type in
                        Button {
                            mealType = type
                            autoAdvance()
                        } label: {
                            HStack {
                                Image(systemName: mealTypeIcon(type))
                                    .font(.body)
                                    .frame(width: 24)
                                Text(type.capitalized)
                                    .font(.body)
                                    .fontWeight(.medium)
                                Spacer()
                                if mealType == type {
                                    Image(systemName: "checkmark")
                                        .font(.callout)
                                        .fontWeight(.semibold)
                                }
                            }
                            .padding(.vertical, Spacing.md)
                            .padding(.horizontal, Spacing.lg)
                            .background(
                                mealType == type
                                    ? AnyShapeStyle(.brand)
                                    : AnyShapeStyle(.fill.quaternary)
                            )
                            .foregroundStyle(
                                mealType == type ? .white : .primary
                            )
                            .clipShape(RoundedRectangle(cornerRadius: CornerRadius.md))
                        }
                        .buttonStyle(.plain)
                    }
                }

                if mealType != nil {
                    Button {
                        advanceStep()
                    } label: {
                        Text("Continue")
                            .fontWeight(.semibold)
                            .frame(maxWidth: .infinity)
                            .frame(height: 44)
                    }
                    .buttonStyle(.borderedProminent)
                    .tint(.brand)
                } else {
                    Button {
                        advanceStep()
                    } label: {
                        Text("Skip")
                            .font(.callout)
                            .foregroundStyle(.secondary)
                    }
                    .padding(.top, Spacing.sm)
                }
            }
            .padding(Spacing.lg)
            .padding(.top, Spacing.md)
        }
    }

    // MARK: - Review Step

    private var reviewStep: some View {
        ScrollView {
            VStack(spacing: Spacing.lg) {
                if isPreviewing || reviewAnalysisKey != reviewKey {
                    // Spinner until the preview for the CURRENT answers resolves — covers
                    // the gap before .task fires and prevents showing/saving a stale result.
                    VStack(spacing: Spacing.md) {
                        ProgressView()
                        Text("Refining with your answers…")
                            .font(.callout)
                            .foregroundStyle(.secondary)
                    }
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, Spacing.xl)
                } else if let shown = reviewAnalysis {
                    // Meal name
                    Text(shown.name)
                        .font(.title2)
                        .fontWeight(.bold)
                        .multilineTextAlignment(.center)
                        .frame(maxWidth: .infinity)

                    // Meal type badge
                    if let mealType {
                        Text(mealType.capitalized)
                            .font(.subheadline)
                            .fontWeight(.medium)
                            .padding(.horizontal, Spacing.md)
                            .padding(.vertical, Spacing.sm)
                            .background(.fill.quaternary, in: Capsule())
                            .foregroundStyle(.secondary)
                    }

                    // Honest notice when the refinement call failed
                    if previewFailed {
                        Text("Couldn't refine with your answers — showing the original estimate.")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                            .multilineTextAlignment(.center)
                            .frame(maxWidth: .infinity)
                    }

                    // Macro totals — the exact values that will be saved
                    MacroGrid(
                        calories: shown.calories,
                        protein: shown.proteinG,
                        carbs: shown.carbsG,
                        fat: shown.fatG
                    )

                    // Item breakdown
                    if !shown.items.isEmpty {
                        ItemBreakdownView(items: shown.items)
                    }

                    // Confirm button — saves the reviewed analysis verbatim
                    Button {
                        onConfirm(shown, mealType)
                    } label: {
                        Group {
                            if isConfirming {
                                HStack(spacing: Spacing.sm) {
                                    ProgressView()
                                        .tint(.white)
                                    Text("Saving...")
                                }
                            } else if previewFailed {
                                Text("Save original estimate")
                            } else if hasChanges {
                                Text("Update & Save")
                            } else {
                                Label("Looks Good", systemImage: "checkmark")
                            }
                        }
                        .fontWeight(.semibold)
                        .frame(maxWidth: .infinity)
                        .frame(height: 44)
                    }
                    .buttonStyle(.borderedProminent)
                    .tint(.brand)
                    .disabled(isConfirming)

                    // Retry the refinement after a failure
                    if previewFailed {
                        Button {
                            Task { await runPreview() }
                        } label: {
                            Text("Retry")
                                .font(.callout)
                                .foregroundStyle(.brand)
                        }
                        .disabled(isConfirming)
                    }
                }
            }
            .padding(Spacing.lg)
            .padding(.top, Spacing.sm)
        }
        .task(id: reviewKey) { await runPreview() }
    }

    // MARK: - Helpers

    private func autoAdvance() {
        UIImpactFeedbackGenerator(style: .light).impactOccurred()
        UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) {
            withAnimation { advanceStep() }
        }
    }

    private func advanceStep() {
        UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
        if currentStep < totalSteps - 1 {
            currentStep += 1
        }
    }

    private func mealTypeIcon(_ type: String) -> String {
        switch type {
        case "breakfast": return "sunrise"
        case "lunch": return "sun.max"
        case "dinner": return "moon.stars"
        case "snack": return "leaf"
        default: return "fork.knife"
        }
    }

    // Drives the confirm-button label. Derived from changedAnswers() so it can never
    // diverge from what's actually sent. A skipped question (no answer) is not a change.
    private var hasChanges: Bool {
        !changedAnswers().isEmpty
    }

    /// Answers the user explicitly changed from the assumed defaults.
    private func changedAnswers() -> [String: String] {
        answers.filter { key, value in
            analysis.questions.first(where: { $0.id == key })?.assumed != value
        }
    }

    /// Identity for the review preview task. Changes when the user enters the review
    /// step or edits an answer, so the dry-run re-fires; goes "idle" off-review so it
    /// doesn't. Leaving/dismissing review cancels any in-flight preview task.
    private var reviewKey: String {
        guard isOnReview else { return "idle" }
        let sig = changedAnswers()
            .sorted { $0.key < $1.key }
            .map { "\($0.key)=\($0.value)" }
            .joined(separator: "&")
        return "review-\(sig)"
    }

    /// Fetch the values that a save would persist and show them on the review step.
    /// No changed answers → the original analysis is what saves. Otherwise dry-run to
    /// recompute; on failure fall back to the original estimate (never strand the user).
    private func runPreview() async {
        guard isOnReview else {
            isPreviewing = false
            return
        }
        let key = reviewKey
        let changed = changedAnswers()
        if changed.isEmpty {
            // Nothing to refine — the original analysis is exactly what a save persists.
            reviewAnalysis = analysis
            reviewAnalysisKey = key
            previewFailed = false
            isPreviewing = false
            return
        }
        // Reuse a successful preview for the same answers — don't burn another Claude call
        // (image previews use Sonnet) just because the user stepped back into review.
        if reviewAnalysisKey == key, reviewAnalysis != nil, !previewFailed {
            isPreviewing = false
            return
        }
        isPreviewing = true
        previewFailed = false
        let refined = await onPreview(changed, mealType)
        // Discard if cancelled or the inputs changed while awaiting — a stale preview must
        // never be shown or committed. (Covers the manual Retry task too, which isn't keyed.)
        guard !Task.isCancelled, reviewKey == key else { return }
        if let refined {
            reviewAnalysis = refined
        } else {
            reviewAnalysis = analysis
            previewFailed = true
        }
        reviewAnalysisKey = key
        isPreviewing = false
    }
}

// MARK: - Item Breakdown View

struct ItemBreakdownView: View {
    let items: [MealItem]

    var body: some View {
        VStack(spacing: 0) {
            ForEach(Array(items.enumerated()), id: \.offset) { index, item in
                if index > 0 {
                    Divider()
                }

                VStack(alignment: .leading, spacing: Spacing.xs) {
                    HStack {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(item.name)
                                .font(.callout)
                                .fontWeight(.medium)
                            Text(item.quantity)
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        }

                        Spacer()

                        HStack(alignment: .firstTextBaseline, spacing: 2) {
                            Text("\(item.calories)")
                                .font(.callout)
                                .fontWeight(.bold)
                                .foregroundStyle(.brand)
                            Text("kcal")
                                .font(.caption2)
                                .foregroundStyle(.brand.opacity(0.6))
                        }
                    }

                    HStack(spacing: Spacing.md) {
                        MacroLabel(label: "P", value: item.proteinG, color: .protein)
                        MacroLabel(label: "C", value: item.carbsG, color: .carbs)
                        MacroLabel(label: "F", value: item.fatG, color: .fat)
                    }
                }
                .padding(.horizontal, Spacing.md)
                .padding(.vertical, Spacing.sm)
            }
        }
        .background(.fill.tertiary, in: RoundedRectangle(cornerRadius: CornerRadius.md))
    }
}

private struct MacroLabel: View {
    let label: String
    let value: Int
    let color: Color

    var body: some View {
        Text("\(label) \(value)g")
            .font(.caption)
            .fontWeight(.medium)
            .foregroundStyle(color)
    }
}

// MARK: - Flow Layout for pills

struct FlowLayout: Layout {
    var spacing: CGFloat = 8

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let result = arrangeSubviews(proposal: proposal, subviews: subviews)
        return result.size
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        let result = arrangeSubviews(proposal: proposal, subviews: subviews)
        for (index, position) in result.positions.enumerated() {
            subviews[index].place(at: CGPoint(x: bounds.minX + position.x, y: bounds.minY + position.y), proposal: .unspecified)
        }
    }

    private func arrangeSubviews(proposal: ProposedViewSize, subviews: Subviews) -> (size: CGSize, positions: [CGPoint]) {
        let maxWidth = proposal.width ?? .infinity
        var positions: [CGPoint] = []
        var currentX: CGFloat = 0
        var currentY: CGFloat = 0
        var lineHeight: CGFloat = 0
        var maxX: CGFloat = 0

        for subview in subviews {
            let size = subview.sizeThatFits(.unspecified)
            if currentX + size.width > maxWidth && currentX > 0 {
                currentX = 0
                currentY += lineHeight + spacing
                lineHeight = 0
            }
            positions.append(CGPoint(x: currentX, y: currentY))
            lineHeight = max(lineHeight, size.height)
            currentX += size.width + spacing
            maxX = max(maxX, currentX - spacing)
        }

        return (CGSize(width: maxX, height: currentY + lineHeight), positions)
    }
}

#Preview {
    ClarificationSheet(
        analysis: AnalysisResult(
            name: "Chicken Rice Bowl",
            items: [
                MealItem(name: "Grilled chicken breast", quantity: "~6 oz", calories: 280, proteinG: 42, carbsG: 0, fatG: 12),
                MealItem(name: "White rice", quantity: "~1.5 cups", calories: 310, proteinG: 6, carbsG: 64, fatG: 1),
                MealItem(name: "Soy sauce", quantity: "~1 tbsp", calories: 10, proteinG: 1, carbsG: 1, fatG: 0),
            ],
            calories: 600,
            proteinG: 49,
            carbsG: 65,
            fatG: 13,
            confidence: "medium",
            questions: [
                ClarificationQuestion(id: "q1", question: "How much rice?", options: ["~1 cup", "~1.5 cups", "~2 cups"], assumed: "~1.5 cups", itemIndex: 1),
                ClarificationQuestion(id: "q2", question: "How was the chicken prepared?", options: ["Grilled", "Fried", "Baked"], assumed: "Grilled", itemIndex: 0),
            ],
            saved: false
        ),
        onPreview: { _, _ in nil },
        onConfirm: { _, _ in },
        isConfirming: false
    )
}
