import SwiftUI

struct ClarificationSheet: View {
    let analysis: AnalysisResult
    let onConfirm: ([String: String], String?) -> Void
    let isConfirming: Bool

    @Environment(\.dismiss) private var dismiss
    @State private var answers: [String: String] = [:]
    @State private var customInputs: [String: String] = [:]
    @State private var showingCustom: Set<String> = []
    @State private var mealType: String?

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

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: Spacing.lg) {
                    // Meal name + confidence
                    VStack(spacing: Spacing.sm) {
                        Text(analysis.name)
                            .font(.title2)
                            .fontWeight(.bold)
                            .multilineTextAlignment(.center)

                        ConfidenceBadge(confidence: analysis.confidence)
                    }
                    .frame(maxWidth: .infinity)
                    .padding(.top, Spacing.sm)

                    // Macro totals
                    MacroGrid(
                        calories: analysis.calories,
                        protein: analysis.proteinG,
                        carbs: analysis.carbsG,
                        fat: analysis.fatG
                    )

                    // Item breakdown
                    if !analysis.items.isEmpty {
                        ItemBreakdownView(items: analysis.items)
                    }

                    // Questions
                    if !analysis.questions.isEmpty {
                        VStack(alignment: .leading, spacing: Spacing.md) {
                            Text("Quick Questions")
                                .font(.subheadline)
                                .fontWeight(.semibold)
                                .foregroundStyle(.secondary)

                            ForEach(analysis.questions) { question in
                                QuestionView(
                                    question: question,
                                    selectedAnswer: answers[question.id] ?? question.assumed,
                                    isShowingCustom: showingCustom.contains(question.id),
                                    customInput: customInputs[question.id] ?? "",
                                    onSelectOption: { option in
                                        answers[question.id] = option
                                        showingCustom.remove(question.id)
                                    },
                                    onToggleCustom: {
                                        if showingCustom.contains(question.id) {
                                            showingCustom.remove(question.id)
                                        } else {
                                            showingCustom.insert(question.id)
                                            if let custom = customInputs[question.id], !custom.isEmpty {
                                                answers[question.id] = custom
                                            }
                                        }
                                    },
                                    onCustomInputChange: { value in
                                        customInputs[question.id] = value
                                        answers[question.id] = value
                                    }
                                )
                            }
                        }
                        .padding(Spacing.md)
                        .background(.fill.tertiary, in: RoundedRectangle(cornerRadius: CornerRadius.md))
                    }

                    // Meal type picker
                    VStack(alignment: .leading, spacing: Spacing.sm) {
                        Text("Meal Type")
                            .font(.subheadline)
                            .fontWeight(.semibold)
                            .foregroundStyle(.secondary)

                        HStack(spacing: Spacing.sm) {
                            ForEach(Self.mealTypes, id: \.self) { type in
                                Button {
                                    mealType = mealType == type ? nil : type
                                } label: {
                                    Text(type.capitalized)
                                        .font(.subheadline)
                                        .fontWeight(.medium)
                                        .padding(.horizontal, Spacing.md)
                                        .padding(.vertical, Spacing.sm)
                                        .background(
                                            mealType == type
                                                ? AnyShapeStyle(.brand)
                                                : AnyShapeStyle(.fill.quaternary)
                                        )
                                        .foregroundStyle(
                                            mealType == type ? .white : .primary
                                        )
                                        .clipShape(Capsule())
                                }
                                .buttonStyle(.plain)
                            }
                        }
                    }

                    // Confirm button
                    Button {
                        let changedAnswers = answers.filter { key, value in
                            analysis.questions.first(where: { $0.id == key })?.assumed != value
                        }
                        onConfirm(changedAnswers, mealType)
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
            }
            .navigationTitle("Review Meal")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
            }
        }
        .presentationDetents([.medium, .large])
        .onAppear {
            // Initialize answers with assumed values
            for q in analysis.questions {
                answers[q.id] = q.assumed
            }
            mealType = Self.suggestMealType()
        }
    }

    private var hasChanges: Bool {
        analysis.questions.contains { q in
            answers[q.id] != q.assumed
        }
    }
}

// MARK: - Question View

private struct QuestionView: View {
    let question: ClarificationQuestion
    let selectedAnswer: String
    let isShowingCustom: Bool
    let customInput: String
    let onSelectOption: (String) -> Void
    let onToggleCustom: () -> Void
    let onCustomInputChange: (String) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.sm) {
            Text(question.question)
                .font(.callout)
                .fontWeight(.medium)

            // Option pills
            FlowLayout(spacing: Spacing.sm) {
                ForEach(question.options, id: \.self) { option in
                    Button {
                        onSelectOption(option)
                    } label: {
                        Text(option)
                            .font(.subheadline)
                            .fontWeight(.medium)
                            .padding(.horizontal, Spacing.md)
                            .padding(.vertical, Spacing.sm)
                            .background(
                                selectedAnswer == option && !isShowingCustom
                                    ? AnyShapeStyle(.brand)
                                    : AnyShapeStyle(.fill.quaternary)
                            )
                            .foregroundStyle(
                                selectedAnswer == option && !isShowingCustom
                                    ? .white
                                    : .primary
                            )
                            .clipShape(Capsule())
                    }
                    .buttonStyle(.plain)
                }

                Button {
                    onToggleCustom()
                } label: {
                    Text("Other...")
                        .font(.subheadline)
                        .fontWeight(.medium)
                        .padding(.horizontal, Spacing.md)
                        .padding(.vertical, Spacing.sm)
                        .background(
                            isShowingCustom
                                ? AnyShapeStyle(.brand)
                                : AnyShapeStyle(.fill.quaternary)
                        )
                        .foregroundStyle(isShowingCustom ? .white : .primary)
                        .clipShape(Capsule())
                }
                .buttonStyle(.plain)
            }

            if isShowingCustom {
                TextField("Type your answer...", text: Binding(
                    get: { customInput },
                    set: { onCustomInputChange($0) }
                ))
                .textFieldStyle(.roundedBorder)
                .font(.subheadline)
            }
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
        onConfirm: { _, _ in },
        isConfirming: false
    )
}
