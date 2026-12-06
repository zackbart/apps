import CryptoKit
import Foundation

enum AutoFillTOTP {
    enum Algorithm: String, Equatable, Sendable {
        case sha1 = "SHA1"
        case sha256 = "SHA256"
        case sha512 = "SHA512"
    }

    enum Failure: LocalizedError, Equatable {
        case emptySecret
        case invalidBase32
        case invalidURI
        case hotpUnsupported
        case unsupportedAlgorithm(String)
        case unsupportedDigits(String)
        case invalidPeriod(String)

        var errorDescription: String? {
            switch self {
            case .emptySecret: return "This login has no one-time code secret."
            case .invalidBase32: return "The one-time code secret isn’t valid Base32."
            case .invalidURI: return "The one-time code isn’t a valid otpauth://totp URI."
            case .hotpUnsupported: return "Counter-based (HOTP) codes aren’t supported."
            case let .unsupportedAlgorithm(v): return "Unsupported one-time code algorithm: \(v)."
            case let .unsupportedDigits(v): return "Unsupported one-time code length: \(v)."
            case let .invalidPeriod(v): return "Invalid one-time code period: \(v)."
            }
        }
    }

    struct Parsed {
        let algorithm: Algorithm
        let digits: Int
        let period: UInt64
        let key: WipeableData
    }

    static func parse(_ secretBuffer: WipeableData) throws -> Parsed {
        var rawBytes = secretBuffer.copyBytes()
        defer { WipeableData.zeroize(&rawBytes) }
        guard let raw = String(data: rawBytes, encoding: .utf8) else {
            throw Failure.invalidBase32
        }
        return try parse(raw)
    }

    static func parse(_ rawValue: String) throws -> Parsed {
        let trimmed = rawValue.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { throw Failure.emptySecret }
        guard let schemeRange = trimmed.range(of: "://") else {
            var key = try decodeBase32(trimmed)
            let wrapped = WipeableData(key)
            WipeableData.zeroize(&key)
            return Parsed(algorithm: .sha1, digits: 6, period: 30, key: wrapped)
        }
        let scheme = trimmed[..<schemeRange.lowerBound].lowercased()
        guard scheme == "otpauth" else { throw Failure.invalidURI }
        let rest = String(trimmed[schemeRange.upperBound...])
        let parts = rest.split(separator: "?", maxSplits: 1, omittingEmptySubsequences: false)
        let kind = parts[0].split(separator: "/", maxSplits: 1, omittingEmptySubsequences: false).first?.lowercased() ?? ""
        if kind == "hotp" { throw Failure.hotpUnsupported }
        guard kind == "totp" else { throw Failure.invalidURI }
        let query = parts.count > 1 ? String(parts[1]) : ""

        var decodedKey: Data?
        var algorithm: Algorithm = .sha1
        var digits = 6
        var period: UInt64 = 30
        defer {
            if var left = decodedKey {
                WipeableData.zeroize(&left)
            }
        }

        for pair in query.split(separator: "&") {
            let kv = pair.split(separator: "=", maxSplits: 1, omittingEmptySubsequences: false)
            let keyName = kv[0].lowercased()
            let rawVal = kv.count > 1 ? String(kv[1]) : ""
            let val = rawVal.removingPercentEncoding ?? rawVal
            switch keyName {
            case "secret":
                if var existing = decodedKey { WipeableData.zeroize(&existing) }
                decodedKey = try decodeBase32(val)
            case "algorithm":
                let normalized = val.uppercased().replacingOccurrences(of: "-", with: "")
                switch normalized {
                case "SHA1": algorithm = .sha1
                case "SHA256": algorithm = .sha256
                case "SHA512": algorithm = .sha512
                default: throw Failure.unsupportedAlgorithm(val)
                }
            case "digits":
                guard let parsed = Int(val), (6...8).contains(parsed) else {
                    throw Failure.unsupportedDigits(val)
                }
                digits = parsed
            case "period":
                guard let parsed = UInt64(val), (1...3600).contains(parsed) else {
                    throw Failure.invalidPeriod(val)
                }
                period = parsed
            default:
                continue
            }
        }

        guard var keyBytes = decodedKey, !keyBytes.isEmpty else {
            throw Failure.emptySecret
        }
        decodedKey = nil
        let wrapped = WipeableData(keyBytes)
        WipeableData.zeroize(&keyBytes)
        return Parsed(algorithm: algorithm, digits: digits, period: period, key: wrapped)
    }

    static func code(for secretBuffer: WipeableData, at unixSeconds: UInt64 = UInt64(Date().timeIntervalSince1970)) throws -> String {
        let parsed = try parse(secretBuffer)
        defer { parsed.key.wipe() }
        return code(for: parsed, at: unixSeconds)
    }

    static func code(for parsed: Parsed, at unixSeconds: UInt64) -> String {
        var counter = (unixSeconds / parsed.period).bigEndian
        let counterData = withUnsafeBytes(of: &counter) { Data($0) }
        var macBytes = parsed.key.withUnsafeBytes { keyRaw -> Data in
            let symmetricKey = SymmetricKey(data: keyRaw)
            switch parsed.algorithm {
            case .sha1:
                return Data(HMAC<Insecure.SHA1>.authenticationCode(for: counterData, using: symmetricKey))
            case .sha256:
                return Data(HMAC<SHA256>.authenticationCode(for: counterData, using: symmetricKey))
            case .sha512:
                return Data(HMAC<SHA512>.authenticationCode(for: counterData, using: symmetricKey))
            }
        }
        defer { WipeableData.zeroize(&macBytes) }
        let offset = Int(macBytes[macBytes.count - 1] & 0x0F)
        let truncated = (UInt32(macBytes[offset] & 0x7F) << 24)
            | (UInt32(macBytes[offset + 1]) << 16)
            | (UInt32(macBytes[offset + 2]) << 8)
            | UInt32(macBytes[offset + 3])
        var modulus: UInt32 = 1
        for _ in 0..<parsed.digits { modulus *= 10 }
        let value = truncated % modulus
        let raw = String(value)
        if raw.count >= parsed.digits { return raw }
        return String(repeating: "0", count: parsed.digits - raw.count) + raw
    }

    static func decodeBase32(_ input: String) throws -> Data {
        var cleaned: [UInt8] = []
        cleaned.reserveCapacity(input.utf8.count)
        for byte in input.utf8 {
            if byte == 0x20 || byte == 0x09 || byte == 0x0A || byte == 0x0D || byte == 0x2D || byte == 0x3D {
                continue
            }
            let upper = (byte >= 97 && byte <= 122) ? (byte - 32) : byte
            cleaned.append(upper)
        }
        guard !cleaned.isEmpty else { throw Failure.emptySecret }
        var out = Data()
        out.reserveCapacity((cleaned.count * 5) / 8)
        var buffer: UInt32 = 0
        var bits = 0
        for ch in cleaned {
            let val: UInt32
            if ch >= 65 && ch <= 90 {
                val = UInt32(ch - 65)
            } else if ch >= 50 && ch <= 55 {
                val = UInt32(ch - 50 + 26)
            } else {
                WipeableData.zeroize(&out)
                throw Failure.invalidBase32
            }
            buffer = (buffer << 5) | val
            bits += 5
            if bits >= 8 {
                bits -= 8
                out.append(UInt8((buffer >> bits) & 0xFF))
            }
        }
        if bits > 0 {
            let mask = UInt32((1 << bits) - 1)
            if (buffer & mask) != 0 {
                WipeableData.zeroize(&out)
                throw Failure.invalidBase32
            }
        }
        guard !out.isEmpty else { throw Failure.emptySecret }
        return out
    }
}
