import XCTest
@testable import Deadbolt

final class ModelTests: XCTestCase {
    private func decode<T: Decodable>(_ type: T.Type, _ json: String) throws -> T {
        try JSONDecoder().decode(T.self, from: Data(json.utf8))
    }

    func testStatusDecodesUpstreamShape() throws {
        let status = try decode(DaemonStatus.self, """
        {"pid":1,"version":"0.0.0","protocol":38,"home":"/x","initialized":true,"unlocked":false,"locks_in_secs":null,
         "device":{"id":"ab12","name":"iPhone","this":true,"connected":false,"last_seen":1764950000},
         "vaults":[{"id":"v1","name":"personal","default":true,"members":2,"member":true,"error":null}],
         "peers_online":1,"peers":2,"touch_id_available":false,"touch_id_enabled":false,"touch_id_ready":false,"touch_id_reset":false,
         "caller":{"class":"caller"}}
        """)
        XCTAssertTrue(status.initialized)
        XCTAssertEqual(status.vaults.first?.name, "personal")
        XCTAssertEqual(status.device?.lastSeen, Date(timeIntervalSince1970: 1_764_950_000))
        XCTAssertEqual(status.peersOnline, 1)
    }

    func testItemDecodesWithoutOptionalFields() throws {
        let item = try decode(Item.self, #"{"id":"0123456789abcdef","kind":"login","label":"GitHub","fields":[{"name":"password","kind":"secret","value":"x"},{"name":"otp","kind":"otp","value":""}]}"#)
        XCTAssertEqual(item.short, "01234567")
        XCTAssertFalse(item.favorite)
        XCTAssertTrue(item.hasCode)
        XCTAssertEqual(item.value("password"), "x")
        XCTAssertTrue(item.fields[0].isSecret)
    }

    func testVaultNamesFollowUpstreamRules() {
        XCTAssertNil(VaultName.problem("work-2"))
        XCTAssertNil(VaultName.problem("a_b"))
        XCTAssertNotNil(VaultName.problem(""))
        XCTAssertNotNil(VaultName.problem("Work"))
        XCTAssertNotNil(VaultName.problem("2fa"))
        XCTAssertNotNil(VaultName.problem("family vault"))
        XCTAssertNotNil(VaultName.problem(String(repeating: "a", count: 65)))
    }

    func testImportPreviewReadsReport() {
        let preview = ImportPreview(["source": "apple-passwords", "new": ["login": 3, "note": 1], "duplicates": 2,
                                     "skipped": [["count": 1, "one": "row without a password", "many": "rows without a password"]]])
        XCTAssertEqual(preview.source, "Apple Passwords")
        XCTAssertEqual(preview.newCount, 4)
        XCTAssertEqual(preview.duplicates, 2)
        XCTAssertEqual(preview.notes, ["1 row without a password"])
    }

    func testListingKeepsReadableRowsWhenOneRowIsMalformed() throws {
        let listing = try decode(ItemListing.self, #"{"items":[{"id":"b","kind":"login","label":"Beta"},{"id":"x","kind":3},{"id":"a","kind":"note","label":"alpha","favorite":true}]}"#)
        XCTAssertEqual(listing.unreadable, 1)
        let tagged = listing.tagged(vault: "v1")
        XCTAssertEqual(tagged.items.map(\.id), ["a", "b"])
        XCTAssertEqual(tagged.items.map(\.vault), ["v1", "v1"])
    }

    func testRuntimeDirectoryStaysPrivateAndFitsTheSocketLimit() {
        let device = URL(fileURLWithPath: "/private/var/mobile/Containers/Data/Application/0F6A6C3D-3F5B-4F43-9C8B-6E8D8B1F2A11/tmp/", isDirectory: true)
        let runtime = DaemonLocation.runtime(process: "app", private: device)
        XCTAssertEqual(runtime.path, "/var/mobile/Containers/Data/Application/0F6A6C3D-3F5B-4F43-9C8B-6E8D8B1F2A11/tmp/run-app")
        XCTAssertLessThanOrEqual(runtime.appendingPathComponent("daemon.sock").path.utf8.count, DaemonLocation.socketPathLimit)
        XCTAssertFalse(runtime.path.contains("AppGroup"))
        let long = URL(fileURLWithPath: "/Users/someone/Library/Developer/CoreSimulator/Devices/AACFDF35-30AF-4E9F-9993-87944008ED34/data/Containers/Data/Application/0F6A6C3D/tmp/", isDirectory: true)
        XCTAssertTrue(DaemonLocation.runtime(process: "app", private: long).path.hasPrefix("/tmp/deadbolt-"))
    }

    func testVaultHintsAcceptNamesAndIdPrefixesOnly() {
        XCTAssertNil(VaultHint.problem(""))
        XCTAssertNil(VaultHint.problem("work"))
        XCTAssertNil(VaultHint.problem("50992d58"))
        XCTAssertNotNil(VaultHint.problem("work; rm -rf ~"))
        XCTAssertNotNil(VaultHint.problem("--vault"))
    }

    func testVaultListParsingKeepsMemberVaultsOnly() {
        let output = "personal\tfe074248\t3 devices\tdefault\nwork    50992d58    2 devices\nold\t8f332480\tremoved\nbroken\t4e050064\tunavailable: bad pack\nnot a vault line\nwork\t50992d58\t2 devices\n"
        XCTAssertEqual(PastedVault.parse(output), [PastedVault(name: "personal", idPrefix: "fe074248"), PastedVault(name: "work", idPrefix: "50992d58")])
    }

    func testBatchCommandUsesIdsOnlyForSharedNames() {
        let vaults = [PastedVault(name: "work", idPrefix: "11111111"), PastedVault(name: "work", idPrefix: "22222222"), PastedVault(name: "family", idPrefix: "33333333")]
        var batch = BatchJoin(vaults, codes: ["a-b-c-d-e", "f-g-h-i-j", "k-l-m-n-o"])
        XCTAssertEqual(batch.command, "deadbolt approve a-b-c-d-e --vault 11111111 &&\ndeadbolt approve f-g-h-i-j --vault 22222222 &&\ndeadbolt approve k-l-m-n-o --vault family")
        XCTAssertFalse(batch.command.contains("#"))
        let joined = try! JSONDecoder().decode(VaultInfo.self, from: Data(#"{"id":"2222222299","name":"work","default":false,"members":2,"member":true,"error":null}"#.utf8))
        XCTAssertFalse(batch.matches(joined, batch.entries[0]))
        XCTAssertTrue(batch.matches(joined, batch.entries[1]))
        batch.entries[0].state = .joined(joined)
        XCTAssertEqual(batch.remaining.map(\.selector), ["22222222", "family"])
        let lone = BatchJoin([PastedVault(name: "personal", idPrefix: "d2ed9f5d")], codes: ["a-b-c-d-e"], among: [PastedVault(name: "personal", idPrefix: "d2ed9f5d"), PastedVault(name: "personal", idPrefix: "139d59ec")])
        XCTAssertEqual(lone.entries.first?.selector, "d2ed9f5d")
    }
}
