import XCTest
@testable import ReadTheBible

final class ModelTests: XCTestCase {
    func testBootstrapFixtureDecodes() throws {
        let data = Data(#"{"date":"2026-08-10","dateLabel":"August 10, 2026","rewindAvailable":0,"translation":{"id":"esv","shortName":"ESV","name":"English Standard Version","note":"Note","href":"https://example.com"},"readings":[],"plan":null,"planRevision":0,"profile":{"email":null,"fontPreference":"crimson-pro","translationPreference":"esv","timeZone":"America/Los_Angeles","deliveryHour":5,"onboarding":null,"isNewReader":true}}"#.utf8)
        let payload = try JSONDecoder().decode(Bootstrap.self, from: data)
        XCTAssertEqual(payload.translation.id, "esv")
        XCTAssertTrue(payload.profile.isNewReader)
    }

    func testReadingFontValuesMatchAPI() {
        XCTAssertEqual(ReadingFont.ebGaramond.rawValue, "eb-garamond")
        XCTAssertEqual(ReadingFont.crimsonPro.baseSize, 19)
        XCTAssertEqual(ReadingFont.lexend.baseSize, 17)
    }

    func testGzipCorpusDecompression() throws {
        let compressed = try XCTUnwrap(Data(base64Encoded: "H4sIADlremoAA6tWys9WsiopKk2tBQCQX9SnCwAAAA=="))
        var error: NSError?
        let data = try XCTUnwrap(BRSDecompressGzip(compressed, &error))
        XCTAssertEqual(String(data: data, encoding: .utf8), #"{"ok":true}"#)
        XCTAssertNil(error)
    }

    func testKindlePayloadUsesWorkerFieldName() throws {
        let body = APIClient.kindleBody(addresses: ["reader@kindle.com"], enabled: true, confirmed: true)
        XCTAssertEqual(body["senderConfirmed"] as? Bool, true)
        XCTAssertNil(body["confirmed"])
    }

    func testNotificationUsesSelectedTimeZone() {
        let components = NotificationManager.scheduleComponents(hour: 5, timeZone: "America/Los_Angeles")
        XCTAssertEqual(components.hour, 5)
        XCTAssertEqual(components.timeZone?.identifier, "America/Los_Angeles")
    }

    func testOfflineDayAdvance() {
        XCTAssertEqual(OfflineStore.days(from: "2026-08-10", to: "2026-08-13"), 3)
    }
}
