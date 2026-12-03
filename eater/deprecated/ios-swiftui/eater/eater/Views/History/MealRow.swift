import SwiftUI

struct MealRow: View {
    let meal: Meal
    /// Apply the edit sheet's changes: a new eaten-at time and/or a free-text AI edit.
    /// Nil hides the edit affordances.
    var onApplyEdits: ((Date?, String?) async throws -> Void)?
    var onDelete: (() -> Void)?
    var onLogAgain: (() -> Void)?
    /// True while this meal's re-log request is open — the row is disabled so a second
    /// "Log Again" can't create a second copy.
    var isRelogging: Bool = false

    @State private var isExpanded = false
    @State private var showDeleteConfirmation = false
    @State private var showEditSheet = false

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Button {
                UIImpactFeedbackGenerator(style: .light).impactOccurred()
                withAnimation(.snappy) { isExpanded.toggle() }
            } label: {
                HStack {
                    VStack(alignment: .leading, spacing: Spacing.xs) {
                        Text(meal.name)
                            .font(.body)
                            .fontWeight(.medium)
                            .foregroundStyle(.primary)
                            .lineLimit(1)

                        HStack(spacing: 6) {
                            Text("\(meal.calories) kcal")
                                .font(.subheadline)
                                .fontWeight(.semibold)
                                .foregroundStyle(.brand)

                            ConfidenceBadge(confidence: meal.confidence)

                            if let mealType = meal.mealType {
                                Text(mealType.capitalized)
                                    .font(.system(size: 9, weight: .semibold))
                                    .padding(.horizontal, 6)
                                    .padding(.vertical, 2)
                                    .background(.fill.quaternary, in: Capsule())
                                    .foregroundStyle(.secondary)
                            }
                        }
                    }

                    Spacer()

                    Image(systemName: "chevron.down")
                        .font(.caption)
                        .foregroundStyle(.quaternary)
                        .rotationEffect(.degrees(isExpanded ? -180 : 0))
                }
                .padding(Spacing.md)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)

            if isExpanded {
                VStack(alignment: .leading, spacing: Spacing.sm) {
                    MacroGrid(
                        calories: meal.calories,
                        protein: meal.proteinG,
                        carbs: meal.carbsG,
                        fat: meal.fatG
                    )

                    // Item breakdown (new meals)
                    if let items = meal.items, !items.isEmpty {
                        ItemBreakdownView(items: items)
                    }

                    // Portion notes (old meals without items)
                    if meal.items == nil || meal.items?.isEmpty == true,
                       let notes = meal.portionNotes, !notes.isEmpty {
                        VStack(alignment: .leading, spacing: Spacing.xs) {
                            Text("Portion Notes")
                                .font(.caption)
                                .fontWeight(.semibold)
                                .foregroundStyle(.secondary)
                            Text(notes)
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        }
                        .padding(Spacing.sm)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(.fill.tertiary, in: RoundedRectangle(cornerRadius: CornerRadius.sm))
                    }

                    HStack {
                        if onApplyEdits != nil {
                            Button {
                                showEditSheet = true
                            } label: {
                                Label("Edit", systemImage: "pencil")
                                    .font(.caption)
                                    .fontWeight(.medium)
                                    .padding(.horizontal, Spacing.sm)
                                    .padding(.vertical, Spacing.xs)
                            }
                            .buttonStyle(.bordered)
                            .buttonBorderShape(.capsule)
                            .tint(.secondary)
                        }
                        Spacer()
                        if onDelete != nil {
                            Button(role: .destructive) {
                                showDeleteConfirmation = true
                            } label: {
                                Label("Delete", systemImage: "trash")
                                    .font(.caption)
                                    .fontWeight(.medium)
                                    .padding(.horizontal, Spacing.sm)
                                    .padding(.vertical, Spacing.xs)
                            }
                            .buttonStyle(.bordered)
                            .buttonBorderShape(.capsule)
                            .tint(.red)
                        }
                    }
                }
                .padding(.horizontal, Spacing.md)
                .padding(.bottom, Spacing.md)
                .transition(.asymmetric(
                    insertion: .opacity.combined(with: .offset(y: -8)),
                    removal: .opacity
                ))
            }
        }
        .contextMenu {
            if let onLogAgain {
                Button {
                    onLogAgain()
                } label: {
                    Label("Log Again", systemImage: "arrow.clockwise")
                }
            }
            if onApplyEdits != nil {
                Button {
                    showEditSheet = true
                } label: {
                    Label("Edit", systemImage: "pencil")
                }
            }
            if onDelete != nil {
                Button(role: .destructive) {
                    showDeleteConfirmation = true
                } label: {
                    Label("Delete", systemImage: "trash")
                }
            }
        }
        .sheet(isPresented: $showEditSheet) {
            EditMealSheet(
                meal: meal,
                onApply: { consumedAt, prompt in try await onApplyEdits?(consumedAt, prompt) }
            )
        }
        .confirmationDialog(
            "Delete \"\(meal.name)\"?",
            isPresented: $showDeleteConfirmation,
            titleVisibility: .visible
        ) {
            Button("Delete", role: .destructive) {
                onDelete?()
            }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("This meal will be permanently removed.")
        }
        .disabled(isRelogging)
        .opacity(isRelogging ? 0.6 : 1)
    }
}

#Preview {
    MealRow(meal: PreviewData.meal, onDelete: {})
        .padding()
}
