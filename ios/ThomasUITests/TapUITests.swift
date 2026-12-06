// Taps the real app in the simulator, the way a person does in the first seconds after launch.
// On two iPhones with iOS 27.2.1 the app stopped on a touch (issue #1): this test keeps
// touching it and checks after every touch that it still runs.

import XCTest

final class TapUITests: XCTestCase {
    private var app: XCUIApplication!

    override func setUpWithError() throws {
        continueAfterFailure = false
        app = XCUIApplication()
        app.launch()
    }

    private func stillRunning(_ what: String, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertEqual(app.state, .runningForeground, "the app stopped after: \(what)", file: file, line: line)
    }

    private func tap(_ x: CGFloat, _ y: CGFloat, _ what: String) {
        app.coordinate(withNormalizedOffset: CGVector(dx: x, dy: y)).tap()
        stillRunning(what)
    }

    /// Touches right after launch, before the page is in, as the people on the phones did.
    func testTouchesRightAfterLaunch() {
        for i in 0..<12 {
            tap(0.5, 0.15 + CGFloat(i % 6) * 0.13, "an early tap \(i)")
        }
        tap(0.1, 0.07, "the top bar")
        app.swipeUp()
        stillRunning("an early swipe up")
        app.swipeDown()
        stillRunning("an early swipe down")
    }

    func testTouchesOnTheLoadedPage() {
        let web = app.webViews.firstMatch
        XCTAssertTrue(web.waitForExistence(timeout: 20), "no web view")
        // The page is in once it has a link or some text.
        let anything = web.descendants(matching: .any).element(boundBy: 1)
        XCTAssertTrue(anything.waitForExistence(timeout: 20), "the page did not load")
        stillRunning("the page load")

        // The top bar.
        app.staticTexts["Thomas"].firstMatch.tap()
        stillRunning("the name in the top bar")
        tap(0.3, 0.07, "an empty spot of the top bar")

        // Scan, then Cancel.
        let scan = app.buttons["Scan a code"]
        XCTAssertTrue(scan.waitForExistence(timeout: 5))
        scan.tap()
        stillRunning("Scan a code")
        let cancel = app.buttons["Cancel"]
        if cancel.waitForExistence(timeout: 5) {
            cancel.tap()
            stillRunning("Cancel")
        }
        XCTAssertTrue(scan.waitForExistence(timeout: 5))

        // Taps, swipes and a long press on the page.
        for (i, y) in [0.25, 0.4, 0.55, 0.7, 0.85].enumerated() {
            web.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: y)).tap()
            stillRunning("a tap on the page \(i)")
        }
        web.swipeUp()
        stillRunning("a swipe up on the page")
        web.swipeDown()
        stillRunning("a swipe down on the page")
        web.swipeRight()
        stillRunning("a swipe right on the page")
        web.swipeLeft()
        stillRunning("a swipe left on the page")
        web.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).press(forDuration: 1.2)
        stillRunning("a long press on the page")
        web.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).doubleTap()
        stillRunning("a double tap on the page")

        // The links of the page, then back.
        let links = web.links
        let count = min(links.count, 4)
        for i in 0..<count {
            let link = web.links.element(boundBy: i)
            guard link.exists, link.isHittable else { continue }
            link.tap()
            stillRunning("link \(i)")
            sleep(1)
            let back = app.buttons["Back"]
            if back.exists, back.isHittable {
                back.tap()
                stillRunning("Back after link \(i)")
                sleep(1)
            }
        }

        // A burst of quick taps across the screen.
        for i in 0..<20 {
            tap(0.15 + CGFloat(i % 4) * 0.23, 0.1 + CGFloat(i % 5) * 0.2, "a quick tap \(i)")
        }
        stillRunning("the end")
    }
}
