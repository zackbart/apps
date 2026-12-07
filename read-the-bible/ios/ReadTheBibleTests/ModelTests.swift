import CoreText
import UIKit
import XCTest
@testable import ReadTheBible

final class ModelTests: XCTestCase {
    func testBundledOrthodoxCatalogAndSourceSlices() throws {
        let plan = try XCTUnwrap(PlanCatalogFallback.plans.first { $0.id == "orthodox-ten-lists" })
        XCTAssertEqual(PlanCatalogFallback.plans.count, 6)
        XCTAssertEqual(plan.tracks.count, 10)
        XCTAssertEqual(plan.tracks.first { $0.id == "odes" }?.length, 9)
        XCTAssertEqual(plan.tracks.first { $0.id == "psalms" }?.length, 151)
        XCTAssertEqual(plan.controls?.checklist, true)
        let data = Data(#"{"listId":2,"listName":"Odes","reference":"Ode 7","bookCode":"ODE","chapter":7,"verses":[],"audio":null,"sources":[{"bookCode":"DNG","chapter":3,"fromVerse":26,"toVerse":56,"edition":"web-dc"}],"editionName":"World English Bible"}"#.utf8)
        let reading = try JSONDecoder().decode(Reading.self, from: data)
        let source = try XCTUnwrap(reading.sources?.first)
        XCTAssertEqual(source.storageCode, "web-dc/DNG")
        XCTAssertFalse(source.contains(25))
        XCTAssertTrue(source.contains(26))
        XCTAssertTrue(source.contains(56))
        XCTAssertFalse(source.contains(57))
        XCTAssertEqual(try JSONDecoder().decode(Reading.self, from: JSONEncoder().encode(reading)), reading)
    }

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

    /// Every reading face used to come back as its Regular at every setting:
    /// the weight went onto a descriptor that already named a face, where it
    /// matched nothing. Weight now rides the `wght` axis, so the same string
    /// has to measure wider as the reader asks for more of it.
    func testReadingWeightChangesEveryFace() {
        let sample = "Hallowed be thy name" as NSString
        defer {
            UserDefaults.standard.removeObject(forKey: "readingFont")
            UserDefaults.standard.removeObject(forKey: "readingWeight")
        }
        for font in ReadingFont.allCases {
            UserDefaults.standard.set(font.rawValue, forKey: "readingFont")
            var widths: [Int: CGFloat] = [:]
            for weight in stride(from: 300, through: 600, by: 50) {
                UserDefaults.standard.set(weight, forKey: "readingWeight")
                let resolved = Theme.reading()
                widths[weight] = sample.size(withAttributes: [.font: resolved]).width
                let axes = CTFontCopyVariation(resolved) as? [CFNumber: Any] ?? [:]
                print(String(format: "PROBE %@ w=%d name=%@ var=%@ width=%.3f",
                             font.rawValue, weight, resolved.fontName, "\(axes)", widths[weight] ?? 0))
            }
            // Every family's range covers 400 to 600, so every family has to
            // move across it. Below 400 two of the five are clamped, which is
            // what the web does too and is checked separately.
            XCTAssertLessThan(widths[400]!, widths[600]!, "\(font.rawValue) ignores weight")
            XCTAssertLessThanOrEqual(widths[400]!, widths[450]!, "\(font.rawValue) is not monotonic")
            XCTAssertLessThanOrEqual(widths[450]!, widths[500]!, "\(font.rawValue) is not monotonic")
        }
    }

    func testWeightClampsToWhatTheFaceCanDo() {
        // Lora's axis starts at 400, so the web's 300 and its 400 are one face.
        XCTAssertEqual(ReadingFont.lora.font(size: 17, weight: 300),
                       ReadingFont.lora.font(size: 17, weight: 400))
        // Cardo has no axis: it is two static faces, switching where CSS does.
        XCTAssertEqual(ReadingFont.cardo.postScriptName(at: 500), "Cardo-Regular")
        XCTAssertEqual(ReadingFont.cardo.postScriptName(at: 550), "Cardo-Bold")
        XCTAssertEqual(ReadingFont.cardo.font(size: 19, weight: 550).fontName, "Cardo-Bold")
        // The interface face is the same mechanism, not a named instance.
        XCTAssertLessThan(("Read the Bible" as NSString).size(withAttributes: [.font: Theme.ui(15)]).width,
                          ("Read the Bible" as NSString).size(withAttributes: [.font: Theme.ui(15, weight: .semibold)]).width)
    }
}
