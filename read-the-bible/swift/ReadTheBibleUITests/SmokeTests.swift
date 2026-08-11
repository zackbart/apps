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
}
