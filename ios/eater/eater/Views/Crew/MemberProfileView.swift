import SwiftUI

struct MemberProfileView: View {
    let uid: String

    @Environment(AuthService.self) private var auth
    @Environment(CrewService.self) private var crewService

    @State private var profileData: MemberProfileResponse?
    @State private var isLoading = true
    @State private var error: String?

    var body: some View {
        Group {
            if isLoading {
                ProgressView()
                    .tint(.brand)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else if let err = error {
                ContentUnavailableView {
                    Label("Something Went Wrong", systemImage: "exclamationmark.triangle")
                } description: {
                    Text(err)
                } actions: {
                    Button("Try Again") { Task { await load() } }
                }
            } else if let data = profileData {
                profileContent(data)
            }
        }
        .navigationTitle(profileData?.profile.displayName ?? "Profile")
        .navigationBarTitleDisplayMode(.inline)
        .task { await load() }
    }

    private func load() async {
        guard let token = try? await auth.getIDToken() else { return }
        isLoading = true
        error = nil
        if let result = await crewService.loadMemberProfile(uid: uid, idToken: token) {
            profileData = result
        } else {
            error = "Unable to load this member's profile."
        }
        isLoading = false
    }

    @ViewBuilder
    private func profileContent(_ data: MemberProfileResponse) -> some View {
        List {
            // Header card
            Section {
                VStack(spacing: Spacing.md) {
                    AvatarView(displayName: data.profile.displayName, photoURL: data.profile.photoURL, size: 72)

                    Text(data.profile.displayName ?? "Member")
                        .font(.title3)
                        .fontWeight(.bold)

                    // Today's macros
                    todayCard(data.today)
                }
                .frame(maxWidth: .infinity)
                .padding(.vertical, Spacing.sm)
            }
            .listRowBackground(Color.clear)
            .listRowInsets(EdgeInsets())

            // Recent meals
            if !data.recentMeals.isEmpty {
                Section("Recent Meals") {
                    ForEach(data.recentMeals) { meal in
                        ReadOnlyMealRow(meal: meal)
                    }
                }
            }

            // Recent burns
            if !data.recentBurns.isEmpty {
                Section("Recent Workouts") {
                    ForEach(data.recentBurns) { burn in
                        ReadOnlyBurnRow(burn: burn)
                    }
                }
            }
        }
        .listStyle(.insetGrouped)
    }

    @ViewBuilder
    private func todayCard(_ today: MemberToday) -> some View {
        HStack(spacing: 0) {
            TodayStat(label: "Calories", value: "\(today.calories)", unit: "kcal", color: .brand)
            Divider().frame(height: 40)
            TodayStat(label: "Protein", value: "\(today.proteinG)", unit: "g", color: .protein)
            Divider().frame(height: 40)
            TodayStat(label: "Carbs", value: "\(today.carbsG)", unit: "g", color: .carbs)
            Divider().frame(height: 40)
            TodayStat(label: "Fat", value: "\(today.fatG)", unit: "g", color: .fat)
        }
        .padding(Spacing.sm)
        .background(.fill.quaternary, in: RoundedRectangle(cornerRadius: CornerRadius.sm))
    }
}

private struct TodayStat: View {
    let label: String
    let value: String
    let unit: String
    let color: Color

    var body: some View {
        VStack(spacing: 2) {
            Text(label)
                .font(.caption2)
                .foregroundStyle(.secondary)
            HStack(alignment: .lastTextBaseline, spacing: 1) {
                Text(value)
                    .font(.subheadline)
                    .fontWeight(.bold)
                    .foregroundStyle(color)
                Text(unit)
                    .font(.caption2)
                    .foregroundStyle(.secondary)
            }
        }
        .frame(maxWidth: .infinity)
    }
}

// MARK: - Read-only row adapters
// Decision: write lightweight read-only row views that accept APIMealFull/APIBurnFull
// directly, rather than mapping to Meal/Burn (which requires @DocumentID and a Firestore
// import just for the type alias). This keeps the crew models clean and avoids coupling
// the Firestore model to the API-layer Crew models.

private struct ReadOnlyMealRow: View {
    let meal: APIMealFull
    @State private var isExpanded = false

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
                MacroGrid(
                    calories: meal.calories,
                    protein: meal.proteinG,
                    carbs: meal.carbsG,
                    fat: meal.fatG
                )
                .padding(.horizontal, Spacing.md)
                .padding(.bottom, Spacing.md)
                .transition(.asymmetric(
                    insertion: .opacity.combined(with: .offset(y: -8)),
                    removal: .opacity
                ))
            }
        }
    }
}

private struct ReadOnlyBurnRow: View {
    let burn: APIBurnFull

    private var whenLabel: String {
        let calendar = Calendar.current
        let time = burn.date.formatted(.dateTime.hour().minute())
        if calendar.isDateInToday(burn.date) {
            return "Today, \(time)"
        } else if calendar.isDateInYesterday(burn.date) {
            return "Yesterday, \(time)"
        }
        let day = burn.date.formatted(.dateTime.weekday(.abbreviated).month(.abbreviated).day())
        return "\(day), \(time)"
    }

    var body: some View {
        HStack(spacing: Spacing.sm) {
            Image(systemName: "flame.fill")
                .foregroundStyle(.burn)
                .frame(width: 28, height: 28)
                .background(.burn.opacity(0.1), in: Circle())

            VStack(alignment: .leading, spacing: Spacing.xs) {
                Text(burn.activityName)
                    .font(.body)
                    .fontWeight(.medium)
                    .lineLimit(1)

                HStack(spacing: 6) {
                    Text("-\(burn.calories) kcal")
                        .font(.subheadline)
                        .fontWeight(.semibold)
                        .foregroundStyle(.burn)

                    Text("·")
                        .foregroundStyle(.quaternary)

                    Text(whenLabel)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)

                    if let duration = burn.durationMinutes {
                        Text("·")
                            .foregroundStyle(.quaternary)
                        Text("\(duration) min")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                }
            }

            Spacer(minLength: 0)
        }
        .padding(Spacing.md)
    }
}
