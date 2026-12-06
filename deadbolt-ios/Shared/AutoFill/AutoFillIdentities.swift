import AuthenticationServices
import Foundation

struct AutoFillIdentitySummary: Sendable {
    let itemId: String
    let title: String
    let username: String
    let origins: [AutoFillOrigin]
    let hasPassword: Bool
    let hasTotp: Bool
}

enum AutoFillIdentities {
    static func recordID(vaultID: String, itemID: String) -> String {
        "\(vaultID):\(itemID)"
    }

    static func parse(_ recordID: String?) -> (vaultID: String, itemID: String)? {
        guard let parts = recordID?.split(separator: ":"), parts.count == 2 else { return nil }
        return (String(parts[0]), String(parts[1]))
    }

    static func build(summariesByVault: [String: [AutoFillIdentitySummary]]) -> [any ASCredentialIdentity] {
        var identities: [any ASCredentialIdentity] = []
        for vaultID in summariesByVault.keys.sorted() {
            guard let items = summariesByVault[vaultID] else { continue }
            for item in items {
                let record = recordID(vaultID: vaultID, itemID: item.itemId)
                var seenServices = Set<String>()
                let services = item.origins.compactMap { origin -> ASCredentialServiceIdentifier? in
                    let service = origin.credentialServiceIdentifier
                    let key = "\(service.type.rawValue):\(service.identifier)"
                    return seenServices.insert(key).inserted ? service : nil
                }
                if item.hasPassword {
                    for service in services {
                        identities.append(ASPasswordCredentialIdentity(
                            serviceIdentifier: service,
                            user: item.username,
                            recordIdentifier: record
                        ))
                    }
                }
                if item.hasTotp {
                    let label = item.username.isEmpty ? item.title : item.username
                    for service in services {
                        identities.append(ASOneTimeCodeCredentialIdentity(
                            serviceIdentifier: service,
                            label: label,
                            recordIdentifier: record
                        ))
                    }
                }
            }
        }
        return identities
    }

    static func publish(summariesByVault: [String: [AutoFillIdentitySummary]]) async {
        let store = ASCredentialIdentityStore.shared
        guard await store.state().isEnabled else { return }
        let items = build(summariesByVault: summariesByVault)
        if items.isEmpty {
            try? await store.removeAllCredentialIdentities()
        } else {
            try? await store.replaceCredentialIdentities(items)
        }
    }

    static func clear() async {
        try? await ASCredentialIdentityStore.shared.removeAllCredentialIdentities()
    }
}
