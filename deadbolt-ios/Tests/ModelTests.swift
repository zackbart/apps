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
}
