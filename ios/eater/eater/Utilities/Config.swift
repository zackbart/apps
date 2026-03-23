import Foundation

enum Config {
    static var apiBaseURL: String {
        Bundle.main.infoDictionary?["API_BASE_URL"] as? String ?? "https://eater-api.zackbart.com"
    }
}
