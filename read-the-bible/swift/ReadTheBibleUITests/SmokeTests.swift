import XCTest

final class SmokeTests: XCTestCase {
    func testPrimaryScreensLaunch() {
        for tab in ["today", "about", "preferences"] {
            let app = XCUIApplication()
            app.launchArguments = ["-UITestSkipOnboarding", "-UITestTab", tab]
            app.launch()
            XCTAssertTrue(app.buttons[tab.capitalized].waitForExistence(timeout: 8))
            app.terminate()
        }
    }

    func testAudioPlayerOpens() {
        let app = XCUIApplication()
        app.launchArguments = ["-UITestSkipOnboarding", "-UITestTab", "today"]
        app.launch()

        let listen = app.buttons["Listen"]
        XCTAssertTrue(listen.waitForExistence(timeout: 8))
        listen.tap()
        XCTAssertTrue(app.staticTexts["Listening"].waitForExistence(timeout: 3))

        let screenshot = XCTAttachment(screenshot: app.screenshot())
        screenshot.name = "Audio player"
        screenshot.lifetime = .keepAlways
        add(screenshot)

        app.buttons["Read"].tap()
        XCTAssertTrue(app.buttons["Listen"].waitForExistence(timeout: 3))
    }
}
