import Foundation
import LocalAuthentication
import Security

enum QuickUnlock {
    private static let passphraseItem = (service: "dev.zackbart.deadbolt.quick-unlock", account: "passphrase")
    private static let v1KeyItem = (service: "dev.zackbart.deadbolt.unlock", account: "vault-key")

    static var privateGroup: String? { group(forInfoKey: "DeadboltPrivateKeychainGroup") }
    static var sharedGroup: String? { group(forInfoKey: "DeadboltKeychainGroup") }

    private static var unsupported: DaemonError {
        DaemonError.failed("\(biometryName) unlock isn’t available in this build.")
    }

    private static var query: [String: Any]? {
        privateGroup.map { item(passphraseItem, in: $0) }
    }

    private static func group(forInfoKey key: String) -> String? {
        guard let group = Bundle.main.object(forInfoDictionaryKey: key) as? String, !group.isEmpty, !group.contains("$(") else { return nil }
        return group
    }

    private static func item(_ item: (service: String, account: String), in group: String) -> [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: item.service,
            kSecAttrAccount as String: item.account,
            kSecAttrSynchronizable as String: false,
            kSecAttrAccessGroup as String: group,
        ]
    }

    static var isEnabled: Bool {
        guard var item = query else { return false }
        let context = LAContext()
        context.interactionNotAllowed = true
        item[kSecUseAuthenticationContext as String] = context
        item[kSecReturnAttributes as String] = true
        let status = SecItemCopyMatching(item as CFDictionary, nil)
        return status == errSecSuccess || status == errSecInteractionNotAllowed
    }

    static var biometryName: String {
        let context = LAContext()
        _ = context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil)
        switch context.biometryType {
        case .faceID: return "Face ID"
        case .touchID: return "Touch ID"
        case .opticID: return "Optic ID"
        default: return "device passcode"
        }
    }

    static func enable(passphrase: String) throws {
        guard var item = query else { throw unsupported }
        var error: Unmanaged<CFError>?
        guard let access = SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly, .biometryCurrentSet, &error) else {
            throw DaemonError.failed("Set a device passcode and \(biometryName) first.")
        }
        guard disable() else { throw DaemonError.failed("Couldn’t replace the passphrase saved for \(biometryName).") }
        item[kSecAttrAccessControl as String] = access
        item[kSecValueData as String] = Data(passphrase.utf8)
        let status = SecItemAdd(item as CFDictionary, nil)
        guard status == errSecSuccess else { throw DaemonError.failed("Couldn’t save the passphrase for \(biometryName) (\(status)).") }
    }

    static func read(reason: String, context: LAContext) throws -> String {
        guard var item = query else { throw unsupported }
        context.localizedReason = reason
        item[kSecUseAuthenticationContext as String] = context
        item[kSecReturnData as String] = true
        item[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: CFTypeRef?
        let status = SecItemCopyMatching(item as CFDictionary, &result)
        if status == errSecItemNotFound { throw DaemonError(code: "not-found", message: "\(biometryName) unlock was reset. Unlock with your passphrase to turn it on again.") }
        guard status == errSecSuccess, let data = result as? Data, let passphrase = String(data: data, encoding: .utf8) else {
            throw DaemonError(code: "cancelled", message: "\(biometryName) didn’t unlock Deadbolt.")
        }
        return passphrase
    }

    @discardableResult
    static func disable() -> Bool {
        guard let query else { return true }
        return removed(SecItemDelete(query as CFDictionary))
    }

    static func purgeSharedItems() -> Bool {
        guard let sharedGroup, sharedGroup != privateGroup else { return true }
        return [passphraseItem, v1KeyItem].map { entry in
            var shared = item(entry, in: sharedGroup)
            shared[kSecAttrSynchronizable as String] = kSecAttrSynchronizableAny
            return removed(SecItemDelete(shared as CFDictionary))
        }.allSatisfy { $0 }
    }

    private static func removed(_ status: OSStatus) -> Bool {
        status == errSecSuccess || status == errSecItemNotFound
    }
}
