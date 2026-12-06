import AuthenticationServices
import Foundation

struct AutoFillOrigin: Codable, Hashable, Sendable {
    let scheme: String
    let host: String
    let port: Int?
    let allowSubdomains: Bool

    var canonicalOrigin: String {
        if let port {
            return "\(scheme)://\(host):\(port)"
        }
        return "\(scheme)://\(host)"
    }

    var displayHost: String {
        if let port {
            return "\(host):\(port)"
        }
        return host
    }

    var credentialServiceIdentifier: ASCredentialServiceIdentifier {
        if allowSubdomains && port == nil && scheme == "https" {
            return ASCredentialServiceIdentifier(identifier: host, type: .domain)
        }
        return ASCredentialServiceIdentifier(identifier: canonicalOrigin, type: .URL)
    }
}

enum AutoFillRequestDestination: Equatable, Sendable {
    case web(scheme: String, host: String, port: Int?)
    case domain(host: String)
    case unmatched(display: String)

    var displayLabel: String {
        switch self {
        case let .web(_, host, port):
            return port.map { "\(host):\($0)" } ?? host
        case let .domain(host):
            return host
        case let .unmatched(display):
            return display.isEmpty ? "Unknown app or site" : display
        }
    }
}

enum AutoFillMatcher {
    private static let multiLabelPublicSuffixes: Set<String> = [
        "co.uk", "org.uk", "ac.uk", "gov.uk", "me.uk", "net.uk",
        "com.au", "net.au", "org.au", "edu.au", "gov.au",
        "co.jp", "ne.jp", "or.jp", "go.jp", "ac.jp",
        "co.nz", "net.nz", "org.nz", "govt.nz",
        "com.br", "net.br", "org.br", "gov.br",
        "com.mx", "org.mx", "gob.mx",
        "co.in", "net.in", "org.in", "gov.in",
        "com.cn", "net.cn", "org.cn", "gov.cn",
        "com.tw", "org.tw", "gov.tw",
        "com.sg", "org.sg", "gov.sg",
        "co.kr", "or.kr", "go.kr",
        "com.hk", "org.hk", "gov.hk",
        "co.za", "org.za", "gov.za",
        "com.tr", "org.tr", "gov.tr",
        "com.ar", "org.ar", "gob.ar",
        "com.pl", "net.pl", "org.pl",
        "co.il", "org.il", "gov.il",
        "github.io", "gitlab.io", "pages.dev", "workers.dev",
        "vercel.app", "netlify.app", "herokuapp.com", "appspot.com",
        "cloudfront.net", "amazonaws.com", "s3.amazonaws.com",
        "azurewebsites.net", "fly.dev", "railway.app", "onrender.com",
        "web.app", "firebaseapp.com", "ngrok.io", "ts.net",
    ]

    static func parseSavedURL(_ raw: String) -> AutoFillOrigin? {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty,
              !trimmed.contains("\\"),
              trimmed.unicodeScalars.allSatisfy({ !CharacterSet.controlCharacters.contains($0) }) else {
            return nil
        }
        let hasScheme = trimmed.contains("://")
        let candidate = hasScheme ? trimmed : "https://\(trimmed)"
        guard let components = URLComponents(string: candidate),
              let rawScheme = components.scheme?.lowercased(),
              rawScheme == "https" || rawScheme == "http",
              components.user == nil,
              components.password == nil,
              let host = normalizeHost(components.url?.host) else {
            return nil
        }
        let loopback = isLoopback(host)
        if rawScheme == "http" && !loopback {
            return nil
        }
        let rawPort = components.port
        if let rawPort, rawPort < 1 || rawPort > 65_535 {
            return nil
        }
        let defaultPort = rawScheme == "https" ? 443 : 80
        let normalizedPort = rawPort == defaultPort ? nil : rawPort
        let allowSubdomains: Bool
        if rawScheme == "https" && normalizedPort == nil && !loopback && !isIPAddress(host) {
            allowSubdomains = registrableDomain(host) == host
        } else {
            allowSubdomains = false
        }
        return AutoFillOrigin(
            scheme: rawScheme,
            host: host,
            port: normalizedPort,
            allowSubdomains: allowSubdomains
        )
    }

    static func parseRequest(_ identifier: ASCredentialServiceIdentifier) -> AutoFillRequestDestination {
        let raw = identifier.identifier.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !raw.isEmpty,
              !raw.contains("\\"),
              raw.unicodeScalars.allSatisfy({ !CharacterSet.controlCharacters.contains($0) }) else {
            return .unmatched(display: raw)
        }
        switch identifier.type {
        case .URL:
            guard raw.contains("://"),
                  let components = URLComponents(string: raw),
                  let scheme = components.scheme?.lowercased(),
                  scheme == "https" || scheme == "http",
                  components.user == nil,
                  components.password == nil,
                  let host = normalizeHost(components.url?.host) else {
                return .unmatched(display: raw)
            }
            if scheme == "http" && !isLoopback(host) {
                return .unmatched(display: raw)
            }
            let rawPort = components.port
            if let rawPort, rawPort < 1 || rawPort > 65_535 {
                return .unmatched(display: raw)
            }
            let defaultPort = scheme == "https" ? 443 : 80
            let port = rawPort == defaultPort ? nil : rawPort
            return .web(scheme: scheme, host: host, port: port)
        case .domain:
            guard !raw.contains("://"),
                  !raw.contains("/"),
                  !raw.contains("@"),
                  !raw.contains("?"),
                  !raw.contains("#"),
                  let components = URLComponents(string: "https://\(raw)"),
                  components.port == nil,
                  components.user == nil,
                  components.password == nil,
                  let host = normalizeHost(components.url?.host),
                  isLoopback(host) || host.contains(".") else {
                return .unmatched(display: raw)
            }
            return .domain(host: host)
        @unknown default:
            return .unmatched(display: raw)
        }
    }

    static func matches(saved: AutoFillOrigin, destination: AutoFillRequestDestination) -> Bool {
        switch destination {
        case .unmatched:
            return false
        case let .web(scheme, host, port):
            guard scheme == saved.scheme else { return false }
            if host == saved.host {
                return saved.port == port
            }
            if saved.allowSubdomains && saved.port == nil && port == nil {
                return host.hasSuffix(".\(saved.host)") && registrableDomain(host) == saved.host
            }
            return false
        case let .domain(host):
            guard saved.scheme == "https" && saved.port == nil else { return false }
            if host == saved.host {
                return true
            }
            if saved.allowSubdomains {
                return host.hasSuffix(".\(saved.host)") && registrableDomain(host) == saved.host
            }
            return false
        }
    }

    static func matches(origins: [AutoFillOrigin], destinations: [AutoFillRequestDestination]) -> Bool {
        for destination in destinations {
            for origin in origins where matches(saved: origin, destination: destination) {
                return true
            }
        }
        return false
    }

    static func matches(origins: [AutoFillOrigin], serviceIdentifiers: [ASCredentialServiceIdentifier]) -> Bool {
        let destinations = serviceIdentifiers.map(parseRequest)
        return matches(origins: origins, destinations: destinations)
    }

    static func requestDisplay(_ destinations: [AutoFillRequestDestination]) -> String {
        guard let first = destinations.first else { return "Unknown app or site" }
        return first.displayLabel
    }

    static func registrableDomain(_ host: String) -> String {
        let labels = host.split(separator: ".").map(String.init)
        guard labels.count >= 2 else { return host }
        if labels.count >= 3 {
            let lastTwo = "\(labels[labels.count - 2]).\(labels[labels.count - 1])"
            if multiLabelPublicSuffixes.contains(lastTwo) {
                return "\(labels[labels.count - 3]).\(lastTwo)"
            }
        }
        let lastTwo = "\(labels[labels.count - 2]).\(labels[labels.count - 1])"
        if multiLabelPublicSuffixes.contains(lastTwo) {
            return host
        }
        return lastTwo
    }

    private static func normalizeHost(_ rawHost: String?) -> String? {
        guard var host = rawHost?.lowercased(), !host.isEmpty else { return nil }
        if host.hasSuffix(".") { host.removeLast() }
        guard !host.isEmpty,
              !host.hasSuffix("."),
              !host.hasPrefix("."),
              !host.contains(".."),
              !host.contains("%"),
              host.unicodeScalars.allSatisfy({ $0.isASCII && !CharacterSet.whitespacesAndNewlines.contains($0) }) else {
            return nil
        }
        if isLoopback(host) || isIPAddress(host) {
            return host
        }
        let labels = host.split(separator: ".", omittingEmptySubsequences: false)
        guard labels.count >= 2 else { return nil }
        for label in labels {
            guard !label.isEmpty,
                  label.count <= 63,
                  !label.hasPrefix("-"),
                  !label.hasSuffix("-"),
                  label.unicodeScalars.allSatisfy({
                      ($0.value >= 97 && $0.value <= 122)
                          || ($0.value >= 48 && $0.value <= 57)
                          || $0.value == 45
                  }) else {
                return nil
            }
        }
        if multiLabelPublicSuffixes.contains(host) {
            return nil
        }
        return host
    }

    private static func isLoopback(_ host: String) -> Bool {
        host == "localhost" || host == "127.0.0.1" || host == "::1" || host == "[::1]"
    }

    private static func isIPAddress(_ host: String) -> Bool {
        if host.contains(":") { return true }
        let parts = host.split(separator: ".")
        guard parts.count == 4 else { return false }
        return parts.allSatisfy { part in
            guard let num = Int(part), num >= 0, num <= 255 else { return false }
            return String(num) == part
        }
    }
}
