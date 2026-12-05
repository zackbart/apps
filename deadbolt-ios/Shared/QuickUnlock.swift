import Foundation
import LocalAuthentication
import Security

enum QuickUnlock {
    private static var query: [String: Any] {
        var value: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: "dev.zackbart.deadbolt.quick-unlock",
            kSecAttrAccount as String: "passphrase",
            kSecAttrSynchronizable as String: false,
        ]
        if let group = Bundle.main.object(forInfoDictionaryKey: "DeadboltKeychainGroup") as? String, !group.contains("$(") {
            value[kSecAttrAccessGroup as String] = group
        }
        return value
    }

    static var isEnabled: Bool {
        var item = query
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
        var error: Unmanaged<CFError>?
        guard let access = SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly, .biometryCurrentSet, &error) else {
            throw DaemonError.failed("Set a device passcode and \(biometryName) first.")
        }
        guard disable() else { throw DaemonError.failed("Couldn’t replace the passphrase saved for \(biometryName).") }
        var item = query
        item[kSecAttrAccessControl as String] = access
        item[kSecValueData as String] = Data(passphrase.utf8)
        let status = SecItemAdd(item as CFDictionary, nil)
        guard status == errSecSuccess else { throw DaemonError.failed("Couldn’t save the passphrase for \(biometryName) (\(status)).") }
    }

    static func read(reason: String, context: LAContext) throws -> String {
        context.localizedReason = reason
        var item = query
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
        removed(SecItemDelete(query as CFDictionary))
    }

    @discardableResult
    static func removeV1Key() -> Bool {
        var item = query
        item[kSecAttrService as String] = "dev.zackbart.deadbolt.unlock"
        item[kSecAttrAccount as String] = "vault-key"
        return removed(SecItemDelete(item as CFDictionary))
    }

    private static func removed(_ status: OSStatus) -> Bool {
        status == errSecSuccess || status == errSecItemNotFound
    }
}
