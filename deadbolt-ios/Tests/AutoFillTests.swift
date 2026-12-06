import AuthenticationServices
import CryptoKit
import XCTest
@testable import Deadbolt

final class AutoFillTests: XCTestCase {
    private func makeTempRoot() throws -> URL {
        let dir = FileManager.default.temporaryDirectory
            .appendingPathComponent("deadbolt-autofill-test-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir
    }

    private func decodeItem(_ json: String) throws -> Item {
        try JSONDecoder().decode(Item.self, from: Data(json.utf8))
    }

    func testCanonicalParserStripsPathQueryFragmentAndRejectsUnsafeInputs() {
        let github = AutoFillMatcher.parseSavedURL("https://GitHub.com/login?token=secret123#frag")
        XCTAssertEqual(github?.scheme, "https")
        XCTAssertEqual(github?.host, "github.com")
        XCTAssertNil(github?.port)
        XCTAssertEqual(github?.allowSubdomains, true)
        XCTAssertEqual(github?.canonicalOrigin, "https://github.com")

        let sub = AutoFillMatcher.parseSavedURL("https://app.example.com:8443/path?x=1")
        XCTAssertEqual(sub?.host, "app.example.com")
        XCTAssertEqual(sub?.port, 8443)
        XCTAssertEqual(sub?.allowSubdomains, false)
        XCTAssertEqual(sub?.canonicalOrigin, "https://app.example.com:8443")

        let loopback = AutoFillMatcher.parseSavedURL("http://127.0.0.1:8080/login")
        XCTAssertEqual(loopback?.scheme, "http")
        XCTAssertEqual(loopback?.host, "127.0.0.1")
        XCTAssertEqual(loopback?.port, 8080)
        XCTAssertEqual(loopback?.allowSubdomains, false)

        XCTAssertNil(AutoFillMatcher.parseSavedURL("http://example.com/login"))
        XCTAssertNil(AutoFillMatcher.parseSavedURL("ftp://example.com"))
        XCTAssertNil(AutoFillMatcher.parseSavedURL("https://user:pass@example.com/login"))
        XCTAssertNil(AutoFillMatcher.parseSavedURL("https://example.com\\@evil.net"))
        XCTAssertNil(AutoFillMatcher.parseSavedURL("javascript:alert(1)"))
        XCTAssertNil(AutoFillMatcher.parseSavedURL("bad..host"))
        XCTAssertNil(AutoFillMatcher.parseSavedURL("co.uk"))
        XCTAssertNil(AutoFillMatcher.parseSavedURL("github.io"))
        XCTAssertNil(AutoFillMatcher.parseSavedURL(""))
    }

    func testStrictDestinationMatcherBlocksSpoofsSiblingSubdomainsAndOpaqueApps() throws {
        let apex = try XCTUnwrap(AutoFillMatcher.parseSavedURL("https://example.com/login"))
        let specificSub = try XCTUnwrap(AutoFillMatcher.parseSavedURL("https://app.example.com/login"))
        let githubPages = try XCTUnwrap(AutoFillMatcher.parseSavedURL("https://my-site.github.io/login"))
        let loopback = try XCTUnwrap(AutoFillMatcher.parseSavedURL("http://127.0.0.1:8080/login"))

        XCTAssertTrue(AutoFillMatcher.matches(origins: [apex], serviceIdentifiers: [
            ASCredentialServiceIdentifier(identifier: "https://example.com/signin", type: .URL),
        ]))
        XCTAssertTrue(AutoFillMatcher.matches(origins: [apex], serviceIdentifiers: [
            ASCredentialServiceIdentifier(identifier: "https://auth.example.com/signin", type: .URL),
        ]))
        XCTAssertTrue(AutoFillMatcher.matches(origins: [apex], serviceIdentifiers: [
            ASCredentialServiceIdentifier(identifier: "example.com", type: .domain),
        ]))

        for spoof in [
            ASCredentialServiceIdentifier(identifier: "https://example.com.evil.net/login", type: .URL),
            ASCredentialServiceIdentifier(identifier: "example.com.evil.net", type: .domain),
            ASCredentialServiceIdentifier(identifier: "https://evil-example.com/login", type: .URL),
            ASCredentialServiceIdentifier(identifier: "https://notexample.com/login", type: .URL),
            ASCredentialServiceIdentifier(identifier: "http://example.com/login", type: .URL),
            ASCredentialServiceIdentifier(identifier: "https://example.com@evil.net/login", type: .URL),
            ASCredentialServiceIdentifier(identifier: "", type: .domain),
            ASCredentialServiceIdentifier(identifier: "OpaqueNativeApp", type: .domain),
            ASCredentialServiceIdentifier(identifier: "   ", type: .URL),
        ] {
            XCTAssertFalse(
                AutoFillMatcher.matches(origins: [apex], serviceIdentifiers: [spoof]),
                "unexpected match for \(spoof.identifier)"
            )
        }

        XCTAssertTrue(AutoFillMatcher.matches(origins: [specificSub], serviceIdentifiers: [
            ASCredentialServiceIdentifier(identifier: "https://app.example.com/dashboard", type: .URL),
        ]))
        XCTAssertFalse(AutoFillMatcher.matches(origins: [specificSub], serviceIdentifiers: [
            ASCredentialServiceIdentifier(identifier: "https://admin.example.com/login", type: .URL),
        ]))
        XCTAssertFalse(AutoFillMatcher.matches(origins: [specificSub], serviceIdentifiers: [
            ASCredentialServiceIdentifier(identifier: "https://example.com/login", type: .URL),
        ]))

        XCTAssertTrue(AutoFillMatcher.matches(origins: [githubPages], serviceIdentifiers: [
            ASCredentialServiceIdentifier(identifier: "https://my-site.github.io/admin", type: .URL),
        ]))
        XCTAssertFalse(AutoFillMatcher.matches(origins: [githubPages], serviceIdentifiers: [
            ASCredentialServiceIdentifier(identifier: "https://evil-site.github.io/login", type: .URL),
        ]))

        XCTAssertTrue(AutoFillMatcher.matches(origins: [loopback], serviceIdentifiers: [
            ASCredentialServiceIdentifier(identifier: "http://127.0.0.1:8080/otp", type: .URL),
        ]))
        XCTAssertFalse(AutoFillMatcher.matches(origins: [loopback], serviceIdentifiers: [
            ASCredentialServiceIdentifier(identifier: "http://127.0.0.1:9090/otp", type: .URL),
        ]))

        XCTAssertEqual(
            AutoFillMatcher.parseRequest(ASCredentialServiceIdentifier(identifier: "", type: .domain)),
            .unmatched(display: "")
        )
        XCTAssertEqual(
            AutoFillMatcher.parseRequest(ASCredentialServiceIdentifier(identifier: "OpaqueApp", type: .domain)),
            .unmatched(display: "OpaqueApp")
        )
    }

    func testRFC6238VectorsAndOtpauthParsing() throws {
        let sha1URI = "otpauth://totp/Test?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&algorithm=SHA1&digits=8&period=30"
        let sha1 = try AutoFillTOTP.parse(sha1URI)
        XCTAssertEqual(AutoFillTOTP.code(for: sha1, at: 59), "94287082")
        XCTAssertEqual(AutoFillTOTP.code(for: sha1, at: 1_111_111_109), "07081804")
        XCTAssertEqual(AutoFillTOTP.code(for: sha1, at: 1_234_567_890), "89005924")

        let sha256Secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZA"
        let sha256 = try AutoFillTOTP.parse("otpauth://totp/Test?secret=\(sha256Secret)&algorithm=SHA256&digits=8&period=30")
        XCTAssertEqual(AutoFillTOTP.code(for: sha256, at: 59), "46119246")

        let sha512Secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNA"
        let sha512 = try AutoFillTOTP.parse("otpauth://totp/Test?secret=\(sha512Secret)&algorithm=SHA512&digits=8&period=30")
        XCTAssertEqual(AutoFillTOTP.code(for: sha512, at: 59), "90693936")

        let bare = try AutoFillTOTP.parse("jbsw y3dp-ehpk 3pxp")
        XCTAssertEqual(bare.digits, 6)
        XCTAssertEqual(bare.period, 30)
        XCTAssertEqual(AutoFillTOTP.code(for: bare, at: 59), "996554")

        XCTAssertThrowsError(try AutoFillTOTP.parse("otpauth://hotp/Test?secret=JBSWY3DPEHPK3PXP")) { err in
            XCTAssertEqual(err as? AutoFillTOTP.Failure, .hotpUnsupported)
        }
        XCTAssertThrowsError(try AutoFillTOTP.parse("not!valid!base32"))
    }

    func testCardsNotesSSHKeysPasskeysAndExtraFieldsNeverEnterAutoFillPlaintext() throws {
        let login = try decodeItem("""
        {"id":"11111111111111111111111111111111","kind":"login","label":"GitHub","fields":[
          {"name":"username","kind":"text","value":"zack@example.com"},
          {"name":"password","kind":"secret","value":"LoginPass!99"},
          {"name":"url","kind":"url","value":"https://github.com/login?secret_query_param=LEAKME"},
          {"name":"otp","kind":"otp","value":"JBSWY3DPEHPK3PXP"},
          {"name":"backup-codes","kind":"secret","value":"BACKUP-CODE-7777"},
          {"name":"notes","kind":"text","value":"PRIVATE-LOGIN-NOTE-8888"}
        ]}
        """)
        let card = try decodeItem("""
        {"id":"22222222222222222222222222222222","kind":"card","label":"Amex","fields":[
          {"name":"number","kind":"secret","value":"4111-1111-1111-9999"},
          {"name":"cvv","kind":"secret","value":"9876"}
        ]}
        """)
        let note = try decodeItem("""
        {"id":"33333333333333333333333333333333","kind":"note","label":"Recovery","fields":[
          {"name":"notes","kind":"secret","value":"SECRET-SEED-PHRASE-WORDS"}
        ]}
        """)
        let ssh = try decodeItem("""
        {"id":"44444444444444444444444444444444","kind":"ssh","label":"Prod Key","fields":[
          {"name":"private-key","kind":"secret","value":"BEGIN-OPENSSH-PRIVATE-KEY-LEAK"}
        ]}
        """)
        let passkey = try decodeItem("""
        {"id":"55555555555555555555555555555555","kind":"passkey","label":"Example Passkey","fields":[
          {"name":"rp-id","kind":"text","value":"example.com"},
          {"name":"private-key","kind":"secret","value":"PASSKEY-PRIVATE-DER-LEAK"}
        ]}
        """)

        let inputs = [login, card, note, ssh, passkey].compactMap(AutoFillCoordinator.buildLoginInput(from:))
        XCTAssertEqual(inputs.count, 1)

        var plaintext = try AutoFillStore.serializePlaintext(
            vaultID: "vault1",
            vaultName: "personal",
            generationID: "gen1",
            revision: 1,
            issuedUnix: 1_700_000_000,
            expiresUnix: 1_700_000_000 + AutoFillStore.leaseSeconds,
            entries: inputs
        )
        defer { WipeableData.zeroize(&plaintext) }
        let text = try XCTUnwrap(String(data: plaintext, encoding: .utf8))

        XCTAssertTrue(text.contains("zack@example.com"))
        XCTAssertTrue(text.contains("github.com"))
        for forbidden in [
            "4111-1111-1111-9999",
            "9876",
            "SECRET-SEED-PHRASE-WORDS",
            "BEGIN-OPENSSH-PRIVATE-KEY-LEAK",
            "PASSKEY-PRIVATE-DER-LEAK",
            "BACKUP-CODE-7777",
            "PRIVATE-LOGIN-NOTE-8888",
            "LEAKME",
            "secret_query_param",
        ] {
            XCTAssertFalse(text.contains(forbidden), "forbidden string leaked into AutoFill plaintext: \(forbidden)")
        }
    }

    func testIdentitiesPublishCanonicalOriginsOnlyAndNoPasskeys() throws {
        let origin1 = try XCTUnwrap(AutoFillMatcher.parseSavedURL("https://github.com/login?token=sensitive"))
        let origin2 = try XCTUnwrap(AutoFillMatcher.parseSavedURL("https://app.example.com:8443/secret/path?k=v"))
        let summary = AutoFillIdentitySummary(
            itemId: "item1",
            title: "GitHub",
            username: "sam@example.com",
            origins: [origin1, origin2],
            hasPassword: true,
            hasTotp: true
        )
        let built = AutoFillIdentities.build(summariesByVault: ["v1": [summary]])
        let passwords = built.compactMap { $0 as? ASPasswordCredentialIdentity }
        let otps = built.compactMap { $0 as? ASOneTimeCodeCredentialIdentity }
        let passkeys = built.compactMap { $0 as? ASPasskeyCredentialIdentity }

        XCTAssertEqual(passwords.count, 2)
        XCTAssertEqual(otps.count, 2)
        XCTAssertEqual(passkeys.count, 0)

        for identity in built {
            let service = identity.serviceIdentifier.identifier
            XCTAssertFalse(service.contains("token"))
            XCTAssertFalse(service.contains("sensitive"))
            XCTAssertFalse(service.contains("/secret/path"))
            XCTAssertFalse(service.contains("?"))
        }
        XCTAssertEqual(passwords[0].serviceIdentifier.type, .domain)
        XCTAssertEqual(passwords[0].serviceIdentifier.identifier, "github.com")
        XCTAssertEqual(passwords[1].serviceIdentifier.type, .URL)
        XCTAssertEqual(passwords[1].serviceIdentifier.identifier, "https://app.example.com:8443")
    }

    func testImmutableGenerationCommitRollbackGCLeaseAndRevocation() throws {
        let root = try makeTempRoot()
        defer { try? FileManager.default.removeItem(at: root) }

        var keys: [String: Data] = [:]
        var cleanedOldFor: [(String, String)] = []
        let origin = try XCTUnwrap(AutoFillMatcher.parseSavedURL("https://github.com/login"))
        let now: UInt64 = 1_700_000_000

        let entry1 = AutoFillLoginInput(
            itemId: "id1",
            title: "GitHub",
            username: "alice@example.com",
            origins: [origin],
            password: WipeableData(utf8: "SuperSecret-Gen1!"),
            totpSecret: WipeableData(utf8: "JBSWY3DPEHPK3PXP")
        )
        let gen1 = try AutoFillStore.commitVault(
            vaultID: "v1",
            vaultName: "personal",
            revision: 1,
            entries: [entry1],
            installID: "inst-1",
            nowUnix: now,
            root: root,
            keyWriter: { data, v, g in keys["\(v):\(g)"] = data },
            oldKeyCleaner: { v, keep in cleanedOldFor.append((v, keep)) }
        )
        XCTAssertEqual(gen1.expiresUnix, now + 7 * 24 * 60 * 60)

        let gen1File = AutoFillStore.generationFileURL(vaultID: "v1", generationID: gen1.generationId, in: root)
        let cipher1 = try Data(contentsOf: gen1File)
        XCTAssertFalse(cipher1.contains(Data("SuperSecret-Gen1!".utf8)))
        XCTAssertFalse(cipher1.contains(Data("alice@example.com".utf8)))
        let resourceValues = try gen1File.resourceValues(forKeys: [.isExcludedFromBackupKey])
        XCTAssertEqual(resourceValues.isExcludedFromBackup, true)

        let key1 = try XCTUnwrap(keys["v1:\(gen1.generationId)"])
        let opened1 = try AutoFillStore.openVault(entry: gen1, keyBuffer: WipeableData(key1), nowUnix: now + 60, root: root)
        XCTAssertEqual(opened1.entries.count, 1)
        XCTAssertEqual(opened1.entries[0].passwordString(), "SuperSecret-Gen1!")
        XCTAssertEqual(try opened1.entries[0].totpCode(at: 59), "996554")

        XCTAssertThrowsError(try AutoFillStore.openVault(
            entry: gen1,
            keyBuffer: WipeableData(key1),
            nowUnix: now + AutoFillStore.leaseSeconds,
            root: root
        )) { err in
            XCTAssertEqual(err as? AutoFillStore.Failure, .expired)
        }

        enum SimulatedKeychainError: Error { case denied }
        XCTAssertThrowsError(try AutoFillStore.commitVault(
            vaultID: "v1",
            vaultName: "personal",
            revision: 2,
            entries: [entry1],
            installID: "inst-1",
            nowUnix: now + 10,
            root: root,
            keyWriter: { _, _, _ in throw SimulatedKeychainError.denied },
            oldKeyCleaner: { _, _ in }
        ))
        XCTAssertEqual(AutoFillStore.readManifest(in: root)?.vaults.first?.generationId, gen1.generationId)
        let filesAfterRollback = try FileManager.default.contentsOfDirectory(
            atPath: AutoFillStore.vaultsDir(in: root).appendingPathComponent("v1").path
        )
        XCTAssertEqual(filesAfterRollback, ["gen-\(gen1.generationId).enc"])

        let entry2 = AutoFillLoginInput(
            itemId: "id1",
            title: "GitHub",
            username: "alice@example.com",
            origins: [origin],
            password: WipeableData(utf8: "RotatedPass-Gen2!"),
            totpSecret: nil
        )
        let gen2 = try AutoFillStore.commitVault(
            vaultID: "v1",
            vaultName: "personal",
            revision: 3,
            entries: [entry2],
            installID: "inst-1",
            nowUnix: now + 20,
            root: root,
            keyWriter: { data, v, g in keys["\(v):\(g)"] = data },
            oldKeyCleaner: { v, keep in cleanedOldFor.append((v, keep)) }
        )
        XCTAssertNotEqual(gen2.generationId, gen1.generationId)
        XCTAssertFalse(FileManager.default.fileExists(atPath: gen1File.path))
        XCTAssertEqual(cleanedOldFor.last?.1, gen2.generationId)

        try AutoFillStore.verifyActiveMembership(vaultID: "v1", generationID: gen2.generationId, nowUnix: now + 30, root: root)
        XCTAssertThrowsError(try AutoFillStore.verifyActiveMembership(vaultID: "v1", generationID: gen1.generationId, nowUnix: now + 30, root: root)) { err in
            XCTAssertEqual(err as? AutoFillStore.Failure, .revoked)
        }

        try AutoFillStore.revokeVault("v1", installID: "inst-1", root: root, deleteKeychain: false)
        XCTAssertTrue(AutoFillStore.activeVaults(in: root).isEmpty)
        XCTAssertThrowsError(try AutoFillStore.verifyActiveMembership(vaultID: "v1", generationID: gen2.generationId, nowUnix: now + 30, root: root)) { err in
            XCTAssertEqual(err as? AutoFillStore.Failure, .revoked)
        }

        try AutoFillStore.wipeAll(root: root, deleteKeychain: false)
        XCTAssertFalse(FileManager.default.fileExists(atPath: root.path))
    }

    @MainActor
    func testPickerStrictFilteringManualOverrideDirectRecheckAndRevocation() throws {
        let root = try makeTempRoot()
        defer { try? FileManager.default.removeItem(at: root) }

        var keys: [String: Data] = [:]
        let now = UInt64(Date().timeIntervalSince1970)
        let ghOrigin = try XCTUnwrap(AutoFillMatcher.parseSavedURL("https://github.com/login"))
        let amzOrigin = try XCTUnwrap(AutoFillMatcher.parseSavedURL("https://amazon.com/ap/signin"))

        let manifestEntry = try AutoFillStore.commitVault(
            vaultID: "v1",
            vaultName: "personal",
            revision: 1,
            entries: [
                AutoFillLoginInput(itemId: "gh", title: "GitHub", username: "sam", origins: [ghOrigin], password: WipeableData(utf8: "gh-pass"), totpSecret: nil),
                AutoFillLoginInput(itemId: "amz", title: "Amazon", username: "sam-shop", origins: [amzOrigin], password: WipeableData(utf8: "amz-pass"), totpSecret: nil),
            ],
            installID: "inst-1",
            nowUnix: now,
            root: root,
            keyWriter: { data, v, g in keys["\(v):\(g)"] = data },
            oldKeyCleaner: { _, _ in }
        )
        let keyData = try XCTUnwrap(keys["v1:\(manifestEntry.generationId)"])
        let opened = try AutoFillStore.openVault(entry: manifestEntry, keyBuffer: WipeableData(keyData), nowUnix: now, root: root)

        let model = PickerModel(rootURL: root)
        var picked: PickerModel.Pick?
        model.complete = { picked = $0 }
        let dest = AutoFillMatcher.parseRequest(ASCredentialServiceIdentifier(identifier: "https://github.com/login", type: .URL))
        model.populateForTesting(request: .passwords(destinations: [dest]), open: [opened])

        XCTAssertEqual(model.strictCandidates.map(\.record.itemId), ["gh"])
        XCTAssertEqual(model.unmatchedCandidates.map(\.record.itemId), ["amz"])

        let unmatched = try XCTUnwrap(model.unmatchedCandidates.first)
        model.select(unmatched)
        XCTAssertNil(picked)
        XCTAssertEqual(model.pendingOverride?.record.itemId, "amz")
        XCTAssertEqual(model.pendingOverride?.savedSitesDisplay, "amazon.com")
        XCTAssertEqual(model.requestingDisplay, "github.com")

        model.confirmOverride()
        XCTAssertEqual(picked, .password(user: "sam-shop", password: "amz-pass"))

        let directModel = PickerModel(rootURL: root)
        var directPicked: PickerModel.Pick?
        directModel.complete = { directPicked = $0 }
        let openedForDirect = try AutoFillStore.openVault(entry: manifestEntry, keyBuffer: WipeableData(keyData), nowUnix: now, root: root)
        let wrongDest = AutoFillMatcher.parseRequest(ASCredentialServiceIdentifier(identifier: "https://evil.example.net/login", type: .URL))
        directModel.populateForTesting(
            request: .one(vaultID: "v1", itemID: "gh", destination: wrongDest, kind: .password),
            open: [openedForDirect]
        )
        XCTAssertNil(directPicked)
        if case .failed = directModel.phase { } else { XCTFail("expected direct destination mismatch to fail") }

        let revokeModel = PickerModel(rootURL: root)
        var revokedPick: PickerModel.Pick?
        revokeModel.complete = { revokedPick = $0 }
        let openedForRevoke = try AutoFillStore.openVault(entry: manifestEntry, keyBuffer: WipeableData(keyData), nowUnix: now, root: root)
        revokeModel.populateForTesting(request: .passwords(destinations: [dest]), open: [openedForRevoke])
        try AutoFillStore.revokeVault("v1", installID: "inst-1", root: root, deleteKeychain: false)
        revokeModel.select(try XCTUnwrap(revokeModel.strictCandidates.first))
        XCTAssertNil(revokedPick)
        if case .failed = revokeModel.phase { } else { XCTFail("expected revoked vault fill to fail") }
    }

    func testWipeableDataZeroesBuffer() {
        let buf = WipeableData(utf8: "SensitiveValue123")
        XCTAssertEqual(buf.utf8String(), "SensitiveValue123")
        buf.wipe()
        XCTAssertTrue(buf.isEmpty)
        XCTAssertNil(buf.utf8String())
    }
}
