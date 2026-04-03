import Foundation

@Observable @MainActor
final class ChallengeService {
    var challenges: [Challenge] = []
    var isLoading = false
    var error: String?

    private static var apiBaseURL: String { Config.apiBaseURL }
    private static var deviceTimezone: String { TimeZone.current.identifier }

    // MARK: - List Challenges

    func loadChallenges(idToken: String) async {
        isLoading = true
        error = nil

        do {
            guard let url = URL(string: "\(Self.apiBaseURL)/challenges") else {
                throw ChallengeError.invalidResponse
            }

            var request = URLRequest(url: url)
            request.httpMethod = "GET"
            request.setValue("Bearer \(idToken)", forHTTPHeaderField: "Authorization")
            request.setValue(Self.deviceTimezone, forHTTPHeaderField: "X-Timezone")
            request.timeoutInterval = 15

            let (data, response) = try await URLSession.shared.data(for: request)

            guard let httpResponse = response as? HTTPURLResponse, httpResponse.statusCode == 200 else {
                print("Load challenges error: \((response as? HTTPURLResponse)?.statusCode ?? 0)")
                throw ChallengeError.invalidResponse
            }

            challenges = try JSONDecoder().decode([Challenge].self, from: data)
        } catch {
            print("Load challenges error: \(error)")
            self.error = "Unable to load challenges. Please try again."
        }

        isLoading = false
    }

    // MARK: - Join Challenge

    func joinChallenge(id: String, idToken: String) async -> Bool {
        do {
            guard let url = URL(string: "\(Self.apiBaseURL)/challenges/\(id)/join") else {
                throw ChallengeError.invalidResponse
            }

            var request = URLRequest(url: url)
            request.httpMethod = "POST"
            request.setValue("Bearer \(idToken)", forHTTPHeaderField: "Authorization")
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.setValue(Self.deviceTimezone, forHTTPHeaderField: "X-Timezone")
            request.timeoutInterval = 15
            request.httpBody = try JSONSerialization.data(withJSONObject: [:] as [String: Any])

            let (_, response) = try await URLSession.shared.data(for: request)

            guard let httpResponse = response as? HTTPURLResponse, httpResponse.statusCode == 200 else {
                print("Join challenge error: \((response as? HTTPURLResponse)?.statusCode ?? 0)")
                throw ChallengeError.invalidResponse
            }

            return true
        } catch {
            print("Join challenge error: \(error)")
            self.error = "Unable to join this challenge. Please try again."
            return false
        }
    }

    // MARK: - Get Progress

    func getProgress(id: String, idToken: String) async -> ChallengeProgress? {
        do {
            guard let url = URL(string: "\(Self.apiBaseURL)/challenges/\(id)/progress") else {
                throw ChallengeError.invalidResponse
            }

            var request = URLRequest(url: url)
            request.httpMethod = "GET"
            request.setValue("Bearer \(idToken)", forHTTPHeaderField: "Authorization")
            request.setValue(Self.deviceTimezone, forHTTPHeaderField: "X-Timezone")
            request.timeoutInterval = 15

            let (data, response) = try await URLSession.shared.data(for: request)

            guard let httpResponse = response as? HTTPURLResponse, httpResponse.statusCode == 200 else {
                print("Get progress error: \((response as? HTTPURLResponse)?.statusCode ?? 0)")
                throw ChallengeError.invalidResponse
            }

            return try JSONDecoder().decode(ChallengeProgress.self, from: data)
        } catch {
            print("Get progress error: \(error)")
            self.error = "Unable to load challenge progress. Please try again."
            return nil
        }
    }
}

private enum ChallengeError: Error {
    case invalidResponse
}
