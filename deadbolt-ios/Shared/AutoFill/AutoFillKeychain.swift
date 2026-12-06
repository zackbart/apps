import Foundation
import LocalAuthentication
import Security

enum AutoFillKeychain {
    static let service = "dev.zackbart.deadbolt.autofill.key.v2"
    private static let legacyService = "dev.zackbart.deadbolt.autofill.bundle"

    enum Failure: LocalizedError {
        case status(OSStatus)
        case unavailable

        var errorDescription: String? {
            switch self {
            case .unavailable:
                return "Set a device passcode and Face ID or Touch ID to use AutoFill."
            case let .status(status):
                let detail = SecCopyErrorMessageString(status, nil) as String? ?? "error \(status)"
                return "AutoFill Keychain error: \(detail)"
            }
        }
    }

    static var accessGroup: String? {
        guard let group = Bundle.main.object(forInfoDictionaryKey: "DeadboltKeychainGroup") as? String,
              !group.isEmpty, !group.contains("$(") else { return nil }
        return group
    }

    static func account(vaultID: String, generationID: String) -> String {
        "key-\(vaultID)-\(generationID)"
    }

    private static func baseQuery(service: String = service, account: String? = nil) -> [String: Any] {
        var query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrSynchronizable as String: false,
        ]
        if let account {
            query[kSecAttrAccount as String] = account
        }
        if let group = accessGroup {
            query[kSecAttrAccessGroup as String] = group
        }
        return query
    }

    static func setKey(_ keyData: Data, vaultID: String, generationID: String) throws {
        var cfError: Unmanaged<CFError>?
        guard let access = SecAccessControlCreateWithFlags(
            nil,
            kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly,
            .biometryCurrentSet,
            &cfError
        ) else {
            throw Failure.unavailable
        }
        let acct = account(vaultID: vaultID, generationID: generationID)
        try deleteKey(vaultID: vaultID, generationID: generationID)
        var item = baseQuery(account: acct)
        item[kSecAttrAccessControl as String] = access
        item[kSecValueData as String] = keyData
        let status = SecItemAdd(item as CFDictionary, nil)
        guard status == errSecSuccess else { throw Failure.status(status) }
    }

    static func key(vaultID: String, generationID: String, context: LAContext) throws -> WipeableData? {
        var query = baseQuery(account: account(vaultID: vaultID, generationID: generationID))
        query[kSecUseAuthenticationContext as String] = context
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var out: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &out)
        switch status {
        case errSecSuccess:
            guard var raw = out as? Data else { return nil }
            let wrapped = WipeableData(raw)
            WipeableData.zeroize(&raw)
            return wrapped
        case errSecItemNotFound:
            return nil
        default:
            throw Failure.status(status)
        }
    }

    static func deleteKey(vaultID: String, generationID: String) throws {
        let status = SecItemDelete(baseQuery(account: account(vaultID: vaultID, generationID: generationID)) as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else {
            throw Failure.status(status)
        }
    }

    static func deleteOldKeys(vaultID: String, keepingGeneration: String?) throws {
        var query = baseQuery()
        let context = LAContext()
        context.interactionNotAllowed = true
        query[kSecUseAuthenticationContext as String] = context
        query[kSecReturnAttributes as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitAll
        var result: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        if status == errSecItemNotFound { return }
        guard status == errSecSuccess, let rows = result as? [[String: Any]] else {
            if status == errSecInteractionNotAllowed { return }
            throw Failure.status(status)
        }
        let prefix = "key-\(vaultID)-"
        let keepAccount = keepingGeneration.map { account(vaultID: vaultID, generationID: $0) }
        for row in rows {
            guard let acct = row[kSecAttrAccount as String] as? String,
                  acct.hasPrefix(prefix),
                  acct != keepAccount else { continue }
            let delStatus = SecItemDelete(baseQuery(account: acct) as CFDictionary)
            guard delStatus == errSecSuccess || delStatus == errSecItemNotFound else {
                throw Failure.status(delStatus)
            }
        }
    }

    static func deleteAllKeys() throws {
        for svc in [service, legacyService] {
            let status = SecItemDelete(baseQuery(service: svc) as CFDictionary)
            guard status == errSecSuccess || status == errSecItemNotFound else {
                throw Failure.status(status)
            }
        }
    }

    static func hasKey(vaultID: String, generationID: String) -> Bool {
        var query = baseQuery(account: account(vaultID: vaultID, generationID: generationID))
        let context = LAContext()
        context.interactionNotAllowed = true
        query[kSecUseAuthenticationContext as String] = context
        query[kSecReturnAttributes as String] = true
        let status = SecItemCopyMatching(query as CFDictionary, nil)
        return status == errSecSuccess || status == errSecInteractionNotAllowed
    }
}
