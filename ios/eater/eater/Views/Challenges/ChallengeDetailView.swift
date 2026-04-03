import SwiftUI

struct ChallengeDetailView: View {
    let challengeId: String

    @Environment(AuthService.self) private var auth
    @Environment(ChallengeService.self) private var challengeService

    @State private var progress: ChallengeProgress?
    @State private var isLoading = true
    @State private var isJoining = false
    @State private var error: String?

    var body: some View {
        Group {
            if isLoading {
                ProgressView()
                    .tint(.brand)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else if let error {
                ContentUnavailableView {
                    Label("Something Went Wrong", systemImage: "exclamationmark.triangle")
                } description: {
                    Text(error)
                } actions: {
                    Button("Try Again") {
                        Task { await load() }
                    }
                }
            } else if let progress {
                detailContent(progress)
            }
        }
        .navigationTitle(progress?.challenge.name ?? "Challenge")
        .navigationBarTitleDisplayMode(.inline)
        .task { await load() }
    }

    private func load() async {
        guard let token = try? await auth.getIDToken() else { return }
        isLoading = true
        error = nil
        if let result = await challengeService.getProgress(id: challengeId, idToken: token) {
            progress = result
        } else {
            error = "Unable to load this challenge."
        }
        isLoading = false
    }

    private var today: String {
        let formatter = DateFormatter()
        formatter.dateFormat = "yyyy-MM-dd"
        formatter.timeZone = .current
        return formatter.string(from: Date())
    }

    @ViewBuilder
    private func detailContent(_ data: ChallengeProgress) -> some View {
        let hasEnded = data.challenge.endDate < today
        let hasStarted = data.challenge.startDate <= today

        ScrollView {
            VStack(spacing: 20) {
                // Header
                VStack(spacing: 8) {
                    Image(systemName: iconName(for: data.challenge.criteria.type))
                        .font(.system(size: 28, weight: .semibold))
                        .foregroundStyle(.brand)
                        .frame(width: 56, height: 56)
                        .background(.brand.opacity(0.12), in: RoundedRectangle(cornerRadius: 16))

                    Text(data.challenge.name)
                        .font(.title3)
                        .fontWeight(.bold)

                    if data.completed {
                        Label("Complete", systemImage: "checkmark.circle.fill")
                            .font(.caption)
                            .fontWeight(.semibold)
                            .foregroundStyle(.green)
                    }

                    Text(dateRange(data.challenge))
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }

                Text(data.challenge.description)
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
                    .padding(.horizontal)

                // Join button
                if !data.joined && !hasEnded {
                    Button {
                        Task { await handleJoin() }
                    } label: {
                        if isJoining {
                            ProgressView()
                                .tint(.white)
                                .frame(maxWidth: .infinity)
                                .padding(.vertical, 12)
                        } else {
                            Text("Join Challenge")
                                .fontWeight(.semibold)
                                .frame(maxWidth: .infinity)
                                .padding(.vertical, 12)
                        }
                    }
                    .buttonStyle(.borderedProminent)
                    .tint(.brand)
                    .disabled(isJoining)
                    .padding(.horizontal)
                }

                if !data.joined && hasEnded {
                    Text("This challenge has ended")
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                        .padding()
                        .frame(maxWidth: .infinity)
                        .background(.secondary.opacity(0.08), in: RoundedRectangle(cornerRadius: 12))
                        .padding(.horizontal)
                }

                // Progress
                if data.joined, let prog = data.progress {
                    // Progress bar
                    VStack(alignment: .leading, spacing: 8) {
                        HStack {
                            Text("Progress")
                                .font(.subheadline)
                                .fontWeight(.semibold)

                            Spacer()

                            Text("\(prog.qualifyingDays) / \(prog.targetDays) days")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                                .monospacedDigit()
                        }

                        ProgressView(value: prog.targetDays > 0 ? min(Double(prog.qualifyingDays) / Double(prog.targetDays), 1.0) : 0)
                            .tint(.brand)

                        if !hasEnded && !data.completed {
                            let remaining = max(0, prog.targetDays - prog.qualifyingDays)
                            Text("\(remaining) more day\(remaining != 1 ? "s" : "") to go")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        }
                    }
                    .padding()
                    .background(.background, in: RoundedRectangle(cornerRadius: 12))
                    .shadow(color: .black.opacity(0.04), radius: 8, y: 2)
                    .padding(.horizontal)

                    // Day grid
                    if hasStarted && !prog.details.isEmpty {
                        VStack(alignment: .leading, spacing: 12) {
                            Text("Daily Progress")
                                .font(.subheadline)
                                .fontWeight(.semibold)

                            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 6), count: 7), spacing: 6) {
                                ForEach(prog.details, id: \.date) { day in
                                    Text("\(dayNumber(day.date))")
                                        .font(.caption2)
                                        .fontWeight(.semibold)
                                        .monospacedDigit()
                                        .frame(height: 34)
                                        .frame(maxWidth: .infinity)
                                        .background(day.met ? .brand.opacity(0.15) : .secondary.opacity(0.08), in: RoundedRectangle(cornerRadius: 8))
                                        .foregroundStyle(day.met ? .brand : .secondary.opacity(0.4))
                                }
                            }

                            HStack(spacing: 16) {
                                HStack(spacing: 4) {
                                    RoundedRectangle(cornerRadius: 3)
                                        .fill(.brand.opacity(0.15))
                                        .frame(width: 12, height: 12)
                                    Text("Met")
                                        .font(.caption2)
                                        .foregroundStyle(.secondary)
                                }
                                HStack(spacing: 4) {
                                    RoundedRectangle(cornerRadius: 3)
                                        .fill(.secondary.opacity(0.08))
                                        .frame(width: 12, height: 12)
                                    Text("Not met")
                                        .font(.caption2)
                                        .foregroundStyle(.secondary)
                                }
                            }
                        }
                        .padding()
                        .background(.background, in: RoundedRectangle(cornerRadius: 12))
                        .shadow(color: .black.opacity(0.04), radius: 8, y: 2)
                        .padding(.horizontal)
                    }
                }
            }
            .padding(.vertical)
        }
        .background(Color(.systemGroupedBackground))
    }

    private func handleJoin() async {
        guard let token = try? await auth.getIDToken() else { return }
        isJoining = true
        let success = await challengeService.joinChallenge(id: challengeId, idToken: token)
        if success {
            await load()
        }
        isJoining = false
    }

    private func iconName(for type: String) -> String {
        switch type {
        case "logging_streak": return "flame.fill"
        case "protein_target": return "target"
        default: return "trophy.fill"
        }
    }

    private func dateRange(_ challenge: ChallengeDetail) -> String {
        let fmt = DateFormatter()
        fmt.dateFormat = "yyyy-MM-dd"
        fmt.timeZone = TimeZone(identifier: "UTC")
        let start = fmt.date(from: challenge.startDate) ?? Date()
        let end = fmt.date(from: challenge.endDate) ?? Date()
        let displayFmt = DateFormatter()
        displayFmt.dateFormat = "MMM d, yyyy"
        return "\(displayFmt.string(from: start)) – \(displayFmt.string(from: end))"
    }

    private func dayNumber(_ dateStr: String) -> Int {
        let fmt = DateFormatter()
        fmt.dateFormat = "yyyy-MM-dd"
        fmt.timeZone = TimeZone(identifier: "UTC")
        let date = fmt.date(from: dateStr) ?? Date()
        return Calendar.current.component(.day, from: date)
    }
}
