import SwiftUI

struct ClarificationSheet: View {
    /// The parked draft. Only `draftId` travels back to the server — the analysis
    /// state stays there.
    let draft: MealDraftResponse
    /// Resolve the draft with the answers the user changed (empty = accept as-is).
    let onSubmit: ([String: String], String?) -> Void
    let isConfirming: Bool
    /// Why the last save attempt failed. Rendered here because this sheet covers the
    /// view that would otherwise show it.
    var error: String?

    @Environment(\.dismiss) private var dismiss
    @State private var answers: [String: String] = [:]
    @State private var customInputs: [String: String] = [:]
    @State private var showingCustom: Set<String> = []
    @State private var mealType: String?
    @State private var currentStep = 0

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
        draft.questions.count + 2
    }

    private var isOnQuestion: Bool {
        currentStep < draft.questions.count
    }

    private var isOnMealType: Bool {
        currentStep == draft.questions.count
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
                    ForEach(Array(draft.questions.enumerated()), id: \.element.id) { index, question in
                        questionStep(question: question, index: index)
                            .tag(index)
                    }

                    // Meal type step
                    mealTypeStep
                        .tag(draft.questions.count)

                    // Review step
                    reviewStep
                        .tag(draft.questions.count + 1)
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
            if draft.questions.isEmpty {
                currentStep = draft.questions.count // meal type step
            }
        }
    }

    private var stepTitle: String {
        if isOnQuestion {
            return "Question \(currentStep + 1) of \(draft.questions.count)"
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
                   itemIndex < draft.items.count {
                    let item = draft.items[itemIndex]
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
                            // Closing "Other" retracts what was typed. Leaving it would
                            // submit an answer with nothing selected on screen.
                            answers.removeValue(forKey: question.id)
                        } else {
                            showingCustom.insert(question.id)
                            // Switching to "Other" drops whichever pill was picked; the
                            // typed text (if any) becomes the answer.
                            setCustomAnswer(customInputs[question.id], for: question.id)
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
                                    setCustomAnswer(newValue, for: question.id)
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
                // Meal name
                Text(draft.name)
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

                // The server re-analyzes with the answers as it saves, so the totals
                // below are the current estimate, not the final one.
                if hasChanges {
                    Text("Your answers are applied when you save.")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .multilineTextAlignment(.center)
                        .frame(maxWidth: .infinity)
                }

                MacroGrid(
                    calories: draft.calories,
                    protein: draft.proteinG,
                    carbs: draft.carbsG,
                    fat: draft.fatG
                )

                // Item breakdown
                if !draft.items.isEmpty {
                    ItemBreakdownView(items: draft.items)
                }

                if let error {
                    Text(error)
                        .font(.caption)
                        .foregroundStyle(.error)
                        .multilineTextAlignment(.center)
                        .frame(maxWidth: .infinity)
                }

                // Resolves the draft: changed answers → refine + save, none → save as-is
                Button {
                    onSubmit(changedAnswers(), mealType)
                } label: {
                    Group {
                        if isConfirming {
                            HStack(spacing: Spacing.sm) {
                                ProgressView()
                                    .tint(.white)
                                Text("Saving...")
                            }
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
            }
            .padding(Spacing.lg)
            .padding(.top, Spacing.sm)
        }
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

    /// Record (or clear) a free-text "Other" answer. Blank text is not an answer — left
    /// in place it would count as a change and trigger a re-analysis for nothing, so the
    /// question falls back to its assumed value instead.
    private func setCustomAnswer(_ text: String?, for questionId: String) {
        let trimmed = (text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty {
            answers.removeValue(forKey: questionId)
        } else {
            answers[questionId] = trimmed
        }
    }

    /// Answers the user explicitly changed from the assumed defaults. An empty result
    /// means "accept as-is", which the service routes to the draft's confirm endpoint.
    private func changedAnswers() -> [String: String] {
        answers.filter { key, value in
            !value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                && draft.questions.first(where: { $0.id == key })?.assumed != value
        }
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
        draft: MealDraftResponse(
            status: .needsClarification,
            draftId: "draft-1",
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
            ]
        ),
        onSubmit: { _, _ in },
        isConfirming: false
    )
}
