import Foundation

enum Config {
    static var apiBaseURL: String {
        #if DEBUG
        return "https://eater.onemany.workers.dev"
        #else
        if let configured = Bundle.main.infoDictionary?["API_BASE_URL"] as? String,
           !configured.contains("$(") {
            return configured
        }
        return "https://eater.onemany.workers.dev"
        #endif
    }
}
