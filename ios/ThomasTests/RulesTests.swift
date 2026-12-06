// The rules of the app that need no hardware. No test touches the network.

import WebKit
import XCTest
@testable import Thomas

private let base = BaseAddress(string: "https://thomas.pdelfino.workers.dev")!

final class BaseAddressTests: XCTestCase {
    func testDefaultAddressReadsCleanly() {
        XCTAssertEqual(base.origin, "https://thomas.pdelfino.workers.dev")
        XCTAssertEqual(base.homeURL.absoluteString, "https://thomas.pdelfino.workers.dev/")
    }

    func testTrailingSlashAndCaseAreNormalised() {
        XCTAssertEqual(BaseAddress(string: "HTTPS://Thomas.PDelfino.Workers.dev/"), base)
    }

    func testLocalServerKeepsItsPort() {
        XCTAssertEqual(BaseAddress(string: "http://localhost:8787")?.origin, "http://localhost:8787")
    }

    func testDefaultPortIsDropped() {
        XCTAssertEqual(BaseAddress(string: "https://thomas.pdelfino.workers.dev:443")?.origin, base.origin)
    }

    func testBrokenAddressesAreRefused() {
        XCTAssertNil(BaseAddress(string: ""))
        XCTAssertNil(BaseAddress(string: "ftp://thomas.pdelfino.workers.dev"))
        XCTAssertNil(BaseAddress(string: "https://a@thomas.pdelfino.workers.dev"))
        XCTAssertNil(BaseAddress(string: "https://thomas.pdelfino.workers.dev/app"))
        XCTAssertNil(BaseAddress(string: "https://thomas.pdelfino.workers.dev/?x=1"))
        XCTAssertNil(BaseAddress(string: "not a url"))
    }

    func testTheBundleCarriesTheBaseAddress() {
        XCTAssertNotNil(Bundle.main.object(forInfoDictionaryKey: "ThomasBaseURL") as? String)
        XCTAssertEqual(BaseAddress.fromBundle().scheme, "https")
    }
}

final class ScanRuleTests: XCTestCase {
    private func accepted(_ text: String) -> String? {
        ScanRule.accept(text, base: base)?.absoluteString
    }

    func testTheThreeKindsOfCodeAreAccepted() {
        XCTAssertEqual(accepted("https://thomas.pdelfino.workers.dev/c/k.1a2b.ev.-.SIG_-x"),
                       "https://thomas.pdelfino.workers.dev/c/k.1a2b.ev.-.SIG_-x")
        XCTAssertEqual(accepted("https://thomas.pdelfino.workers.dev/s/abc"), "https://thomas.pdelfino.workers.dev/s/abc")
        XCTAssertEqual(accepted("https://thomas.pdelfino.workers.dev/link/abc"),
                       "https://thomas.pdelfino.workers.dev/link/abc")
    }

    func testHostCaseAndSurroundingSpaceDoNotMatter() {
        XCTAssertEqual(accepted("  HTTPS://THOMAS.pdelfino.workers.dev/s/abc\n"), "https://thomas.pdelfino.workers.dev/s/abc")
    }

    func testOtherOriginsAreRefused() {
        XCTAssertNil(accepted("https://example.com/c/abc"))
        XCTAssertNil(accepted("https://evil.workers.dev/c/abc"))
        XCTAssertNil(accepted("https://workers.dev/c/abc"))
    }

    func testPlainHttpIsRefused() {
        XCTAssertNil(accepted("http://thomas.pdelfino.workers.dev/c/abc"))
    }

    func testAnotherPortIsRefused() {
        XCTAssertNil(accepted("https://thomas.pdelfino.workers.dev:8443/c/abc"))
    }

    func testLookAlikeHostsAreRefused() {
        XCTAssertNil(accepted("https://thomas.pdelfino.workers.dev.evil.com/c/abc"))
        XCTAssertNil(accepted("https://thomas.pdelfino.workers.dev./c/abc"))
        XCTAssertNil(accepted("https://xthomas.pdelfino.workers.dev/c/abc"))
        XCTAssertNil(accepted("https://sub.thomas.pdelfino.workers.dev/c/abc"))
    }

    func testUserinfoTricksAreRefused() {
        XCTAssertNil(accepted("https://thomas.pdelfino.workers.dev@evil.com/c/abc"))
        XCTAssertNil(accepted("https://evil.com@thomas.pdelfino.workers.dev/c/abc"))
        XCTAssertNil(accepted("https://user:pass@thomas.pdelfino.workers.dev/c/abc"))
        XCTAssertNil(accepted("https://evil.com#@thomas.pdelfino.workers.dev/c/abc"))
        XCTAssertNil(accepted("https://evil.com\\@thomas.pdelfino.workers.dev/c/abc"))
    }

    func testWrongPathsAreRefused() {
        XCTAssertNil(accepted("https://thomas.pdelfino.workers.dev/"))
        XCTAssertNil(accepted("https://thomas.pdelfino.workers.dev/c/"))
        XCTAssertNil(accepted("https://thomas.pdelfino.workers.dev/c"))
        XCTAssertNil(accepted("https://thomas.pdelfino.workers.dev/me"))
        XCTAssertNil(accepted("https://thomas.pdelfino.workers.dev/me/device"))
        XCTAssertNil(accepted("https://thomas.pdelfino.workers.dev/host"))
        XCTAssertNil(accepted("https://thomas.pdelfino.workers.dev/x/c/abc"))
        XCTAssertNil(accepted("https://thomas.pdelfino.workers.dev/c/abc/confirm"))
        XCTAssertNil(accepted("https://thomas.pdelfino.workers.dev/cc/abc"))
        XCTAssertNil(accepted("https://thomas.pdelfino.workers.dev/stamps/abc"))
        XCTAssertNil(accepted("https://thomas.pdelfino.workers.dev/c/.."))
        XCTAssertNil(accepted("https://thomas.pdelfino.workers.dev/c/a%2Fb"))
        XCTAssertNil(accepted("https://thomas.pdelfino.workers.dev/c/" + String(repeating: "a", count: 513)))
    }

    func testQueryAndFragmentAreRefused() {
        XCTAssertNil(accepted("https://thomas.pdelfino.workers.dev/c/abc?next=https://evil.com"))
        XCTAssertNil(accepted("https://thomas.pdelfino.workers.dev/c/abc#x"))
    }

    func testTextThatIsNoAddressIsRefused() {
        XCTAssertNil(accepted(""))
        XCTAssertNil(accepted("hello"))
        XCTAssertNil(accepted("/c/abc"))
        XCTAssertNil(accepted("javascript:alert(1)//thomas.pdelfino.workers.dev/c/abc"))
        XCTAssertNil(accepted("WIFI:S:net;T:WPA;P:pass;;"))
    }

    func testALocalBaseAcceptsItsOwnCodesOnly() {
        let local = BaseAddress(string: "http://localhost:8787")!
        XCTAssertNotNil(ScanRule.accept("http://localhost:8787/s/abc", base: local))
        XCTAssertNil(ScanRule.accept("http://localhost:8788/s/abc", base: local))
        XCTAssertNil(ScanRule.accept("https://thomas.pdelfino.workers.dev/s/abc", base: local))
    }
}

final class StampPageTests: XCTestCase {
    private func id(_ text: String) -> String? {
        StampPage.id(from: URL(string: text), base: base)
    }

    func testTheStampPageGivesItsId() {
        XCTAssertEqual(id("https://thomas.pdelfino.workers.dev/stamps/abc"), "abc")
        XCTAssertEqual(id("https://thomas.pdelfino.workers.dev/stamps/k2m4p6q7r3s5"), "k2m4p6q7r3s5")
        XCTAssertEqual(id("https://thomas.pdelfino.workers.dev/stamps/abc?x=1"), "abc")
    }

    func testTheConfirmAddressKeepsTheStamp() {
        // "The code matches" posts to /stamps/<id>/confirm. The radio must not restart for that.
        XCTAssertEqual(id("https://thomas.pdelfino.workers.dev/stamps/abc/confirm"), "abc")
        XCTAssertEqual(id("https://thomas.pdelfino.workers.dev/stamps/k2m4p6q7r3s5/confirm/"), "k2m4p6q7r3s5")
    }

    func testTheConfirmAddressOfAnotherOriginOrABadIdIsNoStamp() {
        XCTAssertNil(id("https://example.com/stamps/abc/confirm"))
        XCTAssertNil(id("https://thomas.pdelfino.workers.dev/stamps/a%2Fb/confirm"))
        XCTAssertNil(id("https://thomas.pdelfino.workers.dev/x/abc/confirm"))
    }

    func testTheOtherAddressesUnderAStampAreNotThePage() {
        XCTAssertNil(id("https://thomas.pdelfino.workers.dev/stamps/abc/live"))
        XCTAssertNil(id("https://thomas.pdelfino.workers.dev/stamps/abc/reject"))
        XCTAssertNil(id("https://thomas.pdelfino.workers.dev/stamps/abc/near"))
        XCTAssertNil(id("https://thomas.pdelfino.workers.dev/stamps/abc/confirmx"))
        XCTAssertNil(id("https://thomas.pdelfino.workers.dev/stamps/abc/confirm/x"))
        XCTAssertNil(id("https://thomas.pdelfino.workers.dev/stamps/abc/near/token"))
        XCTAssertNil(id("https://thomas.pdelfino.workers.dev/stamps/abc/near/distance"))
    }

    func testNoIdNoStamp() {
        XCTAssertNil(id("https://thomas.pdelfino.workers.dev/stamps/"))
        XCTAssertNil(id("https://thomas.pdelfino.workers.dev/stamps"))
    }

    func testOtherPagesAreNoStamp() {
        XCTAssertNil(id("https://thomas.pdelfino.workers.dev/"))
        XCTAssertNil(id("https://thomas.pdelfino.workers.dev/me"))
        XCTAssertNil(id("https://thomas.pdelfino.workers.dev/s/abc"))
        XCTAssertNil(id("https://thomas.pdelfino.workers.dev/x/stamps/abc"))
    }

    func testAnotherOriginIsNoStamp() {
        XCTAssertNil(id("https://example.com/stamps/abc"))
        XCTAssertNil(id("https://thomas.pdelfino.workers.dev.evil.com/stamps/abc"))
        XCTAssertNil(id("http://thomas.pdelfino.workers.dev/stamps/abc"))
    }

    func testAnIdThatCouldChangeThePathIsRefused() {
        XCTAssertNil(id("https://thomas.pdelfino.workers.dev/stamps/a%2Fb"))
        XCTAssertNil(id("https://thomas.pdelfino.workers.dev/stamps/.."))
        XCTAssertNil(id("https://thomas.pdelfino.workers.dev/stamps/" + String(repeating: "a", count: 65)))
    }

    func testNoAddressNoStamp() {
        XCTAssertNil(StampPage.id(from: nil, base: base))
    }
}

final class DistanceTrackerTests: XCTestCase {
    func testMedian() {
        XCTAssertNil(DistanceTracker.median([]))
        XCTAssertEqual(DistanceTracker.median([3, 1, 2]), 2)
        XCTAssertEqual(DistanceTracker.median([0.5, 9, 0.4, 0.3, 0.45]), 0.45)
        XCTAssertEqual(DistanceTracker.median([1, 2, 3, 4]), 2.5)
    }

    func testNothingIsSentBeforeFiveReadings() {
        var tracker = DistanceTracker()
        for metres in [0.4, 0.41, 0.39, 0.4] { XCTAssertNil(tracker.add(metres: metres)) }
        XCTAssertNil(tracker.latestCm)
    }

    func testTheFirstSendIsTheMedianOfTheFirstFiveInWholeCentimetres() {
        var tracker = DistanceTracker()
        let sent = [0.42, 3.0, 0.40, 0.438, 0.41].map { tracker.add(metres: $0) }
        XCTAssertEqual(sent, [nil, nil, nil, nil, 42])
        XCTAssertEqual(tracker.inFlightCm, [42])
        XCTAssertNil(tracker.sentCm)
        tracker.sendSucceeded(42)
        XCTAssertEqual(tracker.sentCm, 42)
        XCTAssertTrue(tracker.inFlightCm.isEmpty)
    }

    func testRoundingIsToTheNearestCentimetre() {
        var tracker = DistanceTracker()
        for _ in 0 ..< 4 { _ = tracker.add(metres: 1.236) }
        XCTAssertEqual(tracker.add(metres: 1.236), 124)
    }

    func testASimilarDistanceIsNotSentAgain() {
        var tracker = DistanceTracker()
        for _ in 0 ..< 4 { _ = tracker.add(metres: 1.0) }
        XCTAssertEqual(tracker.add(metres: 1.0), 100)
        tracker.sendSucceeded(100)
        for _ in 0 ..< 10 { XCTAssertNil(tracker.add(metres: 0.81)) }
        XCTAssertEqual(tracker.latestCm, 81)
        XCTAssertEqual(tracker.sentCm, 100)
    }

    func testALargerDistanceIsNeverSentAgain() {
        var tracker = DistanceTracker()
        for _ in 0 ..< 5 { _ = tracker.add(metres: 0.5) }
        for _ in 0 ..< 10 { XCTAssertNil(tracker.add(metres: 3.0)) }
    }

    func testADistanceSmallerByTwentyCentimetresIsSentOnce() {
        var tracker = DistanceTracker()
        for _ in 0 ..< 5 { _ = tracker.add(metres: 1.0) }
        let later = (0 ..< 5).map { _ in tracker.add(metres: 0.8) }
        // The median of the last five reaches 80 on the third reading of 0.8.
        XCTAssertEqual(later, [nil, nil, 80, nil, nil])
        XCTAssertEqual(tracker.inFlightCm, [100, 80])
        tracker.sendSucceeded(100)
        tracker.sendSucceeded(80)
        XCTAssertEqual(tracker.sentCm, 80)
    }

    func testAFailedSendCanGoAgain() {
        var tracker = DistanceTracker()
        for _ in 0 ..< 4 { _ = tracker.add(metres: 0.6) }
        XCTAssertEqual(tracker.add(metres: 0.6), 60)
        tracker.sendFailed(60)
        XCTAssertNil(tracker.sentCm)
        XCTAssertTrue(tracker.inFlightCm.isEmpty)
        XCTAssertEqual(tracker.add(metres: 0.6), 60)
    }

    func testAValueInFlightHoldsBackASimilarOne() {
        var tracker = DistanceTracker()
        for _ in 0 ..< 4 { _ = tracker.add(metres: 1.0) }
        XCTAssertEqual(tracker.add(metres: 1.0), 100)
        // No answer yet: 100 is in flight, and a reading less than 20 cm better does not go.
        for _ in 0 ..< 5 { XCTAssertNil(tracker.add(metres: 0.9)) }
        XCTAssertEqual(tracker.bestCm, 100)
    }

    func testTwoOverlappingSendsThatBothFailLeaveNothingSent() {
        var tracker = DistanceTracker()
        for _ in 0 ..< 5 { _ = tracker.add(metres: 1.0) }
        let later = (0 ..< 5).map { _ in tracker.add(metres: 0.8) }
        XCTAssertEqual(later, [nil, nil, 80, nil, nil])
        // Both answers come back failed, in either order.
        tracker.sendFailed(80)
        tracker.sendFailed(100)
        XCTAssertNil(tracker.sentCm)
        XCTAssertNil(tracker.bestCm)
        // Neither value reached the server: the next median goes.
        XCTAssertEqual(tracker.add(metres: 0.8), 80)
    }

    func testTheOrderOfTwoFailuresDoesNotMatter() {
        var tracker = DistanceTracker()
        for _ in 0 ..< 5 { _ = tracker.add(metres: 1.0) }
        for _ in 0 ..< 3 { _ = tracker.add(metres: 0.8) }
        tracker.sendFailed(100)
        XCTAssertEqual(tracker.bestCm, 80)
        tracker.sendFailed(80)
        XCTAssertNil(tracker.bestCm)
    }

    func testASuccessThenAFailureKeepsTheValueTheServerTook() {
        var tracker = DistanceTracker()
        for _ in 0 ..< 5 { _ = tracker.add(metres: 1.0) }
        let later = (0 ..< 5).map { _ in tracker.add(metres: 0.8) }
        XCTAssertEqual(later, [nil, nil, 80, nil, nil])
        tracker.sendSucceeded(100)
        tracker.sendFailed(80)
        XCTAssertEqual(tracker.sentCm, 100)
        XCTAssertTrue(tracker.inFlightCm.isEmpty)
        // 80 never reached the server: the next median 20 cm under 100 goes again.
        XCTAssertEqual(tracker.add(metres: 0.8), 80)
    }

    func testAFailureThenASuccessKeepsTheValueTheServerTook() {
        var tracker = DistanceTracker()
        for _ in 0 ..< 5 { _ = tracker.add(metres: 1.0) }
        for _ in 0 ..< 3 { _ = tracker.add(metres: 0.8) }
        tracker.sendFailed(100)
        tracker.sendSucceeded(80)
        XCTAssertEqual(tracker.sentCm, 80)
        XCTAssertNil(tracker.add(metres: 0.8))
    }

    func testTheSmallestValueTakenStaysSentWhateverTheOrderOfTheAnswers() {
        // The server keeps the smallest value too.
        var tracker = DistanceTracker()
        for _ in 0 ..< 5 { _ = tracker.add(metres: 1.0) }
        for _ in 0 ..< 3 { _ = tracker.add(metres: 0.8) }
        tracker.sendSucceeded(80)
        tracker.sendSucceeded(100)
        XCTAssertEqual(tracker.sentCm, 80)
    }

    func testAnAnswerForAValueNotInFlightChangesNothingInFlight() {
        var tracker = DistanceTracker()
        for _ in 0 ..< 5 { _ = tracker.add(metres: 1.0) }
        tracker.sendFailed(55)
        XCTAssertEqual(tracker.inFlightCm, [100])
    }

    func testBadReadingsAreIgnored() {
        var tracker = DistanceTracker()
        XCTAssertNil(tracker.add(metres: .nan))
        XCTAssertNil(tracker.add(metres: -1))
        XCTAssertNil(tracker.add(metres: .infinity))
        XCTAssertTrue(tracker.readings.isEmpty)
    }

    func testADistanceTheServerWouldRefuseIsNotSent() {
        var tracker = DistanceTracker()
        for _ in 0 ..< 4 { _ = tracker.add(metres: 150) }
        XCTAssertNil(tracker.add(metres: 150))
        XCTAssertEqual(tracker.latestCm, 15_000)
    }
}

final class LoadErrorTests: XCTestCase {
    func testACancelledLoadIsNoFailure() {
        XCTAssertFalse(LoadError.isFailure(domain: NSURLErrorDomain, code: NSURLErrorCancelled))
        XCTAssertFalse(LoadError.isFailure(domain: NSURLErrorDomain, code: -999))
    }

    func testALoadHandedToTheSystemIsNoFailure() {
        // A redirect to another site, handed to Safari: WebKit says "frame load interrupted", code 102
        // in its old error domain.
        XCTAssertFalse(LoadError.isFailure(domain: "WebKitErrorDomain", code: 102))
    }

    func testCode102OfTheOtherWebKitDomainIsAFailure() {
        // WKErrorDomain has no code 102: it is not the interrupted load.
        XCTAssertEqual(WKError.errorDomain, "WKErrorDomain")
        XCTAssertNotEqual(WKError.errorDomain, LoadError.webKitDomain)
        XCTAssertTrue(LoadError.isFailure(domain: WKError.errorDomain, code: 102))
    }

    func testOtherErrorsAreFailures() {
        XCTAssertTrue(LoadError.isFailure(domain: NSURLErrorDomain, code: NSURLErrorNotConnectedToInternet))
        XCTAssertTrue(LoadError.isFailure(domain: NSURLErrorDomain, code: NSURLErrorTimedOut))
        XCTAssertTrue(LoadError.isFailure(domain: NSURLErrorDomain, code: NSURLErrorCannotFindHost))
        XCTAssertTrue(LoadError.isFailure(domain: NSURLErrorDomain, code: 102))
        XCTAssertTrue(LoadError.isFailure(domain: "WebKitErrorDomain", code: 101))
        XCTAssertTrue(LoadError.isFailure(domain: "WebKitErrorDomain", code: -999))
        XCTAssertTrue(LoadError.isFailure(domain: "SomeOtherDomain", code: 102))
    }
}

final class RetryTests: XCTestCase {
    private let page = URL(string: "https://thomas.pdelfino.workers.dev/me")!
    private let scanned = URL(string: "https://thomas.pdelfino.workers.dev/s/abc")!

    func testTheAddressThatFailedIsLoadedAgain() {
        // A scanned code that did not load: the web view still shows the page before.
        XCTAssertEqual(Retry.action(failed: scanned, current: page, base: base), .load(scanned))
        XCTAssertEqual(Retry.action(failed: scanned, current: nil, base: base), .load(scanned))
    }

    func testWithoutAFailedAddressThePageIsReloaded() {
        XCTAssertEqual(Retry.action(failed: nil, current: page, base: base), .reload)
    }

    func testWithNothingShownTheHomePageLoads() {
        XCTAssertEqual(Retry.action(failed: nil, current: nil, base: base), .home)
    }

    func testAnAddressOfAnotherOriginIsNeverLoadedAgain() {
        let other = URL(string: "https://example.com/s/abc")!
        XCTAssertEqual(Retry.action(failed: other, current: page, base: base), .reload)
        XCTAssertEqual(Retry.action(failed: URL(string: "about:blank")!, current: nil, base: base), .home)
    }

    func testOnlyAGetIsRemembered() {
        XCTAssertTrue(Retry.remembers(method: "GET", backForward: false))
        XCTAssertTrue(Retry.remembers(method: "get", backForward: false))
        XCTAssertTrue(Retry.remembers(method: nil, backForward: false))
        XCTAssertFalse(Retry.remembers(method: "POST", backForward: false))
    }

    func testAStepInTheHistoryIsNotRemembered() {
        XCTAssertFalse(Retry.remembers(method: "GET", backForward: true))
    }
}

final class NearClockTests: XCTestCase {
    private func steps(peerSeen: Bool) -> [NearClock.Step] {
        [0, 59, 60, 61, 299, 300, 301].map { NearClock.decide(elapsed: $0, peerSeen: peerSeen) }
    }

    func testTheLimitsAreOneMinuteAndFiveMinutes() {
        XCTAssertEqual(NearClock.peerWaitSeconds, 60)
        XCTAssertEqual(NearClock.maxSeconds, 300)
    }

    func testWithoutThePeerTheStripSaysSoAfterSixtySecondsAndTheRadioGoesOn() {
        XCTAssertEqual(steps(peerSeen: false),
                       [.go, .go, .go, .waitingForPeer, .waitingForPeer, .waitingForPeer, .end])
    }

    func testWithThePeerItGoesOnUntilFiveMinutes() {
        XCTAssertEqual(steps(peerSeen: true), [.go, .go, .go, .go, .go, .go, .end])
    }

    func testJustPastEachLimit() {
        XCTAssertEqual(NearClock.decide(elapsed: 60.001, peerSeen: false), .waitingForPeer)
        XCTAssertEqual(NearClock.decide(elapsed: 300.001, peerSeen: false), .end)
        XCTAssertEqual(NearClock.decide(elapsed: 300.001, peerSeen: true), .end)
    }

    func testATimeThatIsNoNumberEnds() {
        XCTAssertEqual(NearClock.decide(elapsed: .nan, peerSeen: true), .end)
        XCTAssertEqual(NearClock.decide(elapsed: .infinity, peerSeen: false), .end)
    }
}

final class ScanZoomTests: XCTestCase {
    private func factor(_ mm: Double, _ fov: Double) -> Double {
        ScanZoom.factor(minimumFocusDistanceMm: mm, fieldOfViewDegrees: fov)
    }

    func testTheNeededDistance() throws {
        // A 50 mm code filling 40% of the width: 62.5 mm on each side of the middle, over tan(35 degrees).
        let needed = try XCTUnwrap(ScanZoom.neededDistanceMm(fieldOfViewDegrees: 70))
        XCTAssertEqual(needed, 62.5 / tan(35 * Double.pi / 180), accuracy: 1e-9)
        XCTAssertEqual(needed, 89.26, accuracy: 0.01)
    }

    func testAFarFocusIsClampedToTwo() throws {
        let needed = try XCTUnwrap(ScanZoom.neededDistanceMm(fieldOfViewDegrees: 70))
        XCTAssertGreaterThan(200 / needed, 2.0)
        XCTAssertEqual(factor(200, 70), 2.0)
    }

    func testATypicalFocusZoomsInByTheFormula() {
        XCTAssertEqual(factor(100, 70), 100 / (62.5 / tan(35 * Double.pi / 180)), accuracy: 1e-9)
        XCTAssertEqual(factor(100, 70), 1.12, accuracy: 0.01)
    }

    func testACloseFocusNeedsNoZoom() {
        XCTAssertEqual(factor(20, 70), 1.0)
        XCTAssertEqual(factor(89, 70), 1.0)
    }

    func testTheClamps() {
        XCTAssertEqual(factor(10_000, 70), ScanZoom.largest)
        XCTAssertEqual(factor(1, 70), ScanZoom.smallest)
        XCTAssertEqual(factor(1000, 179), 2.0)
        XCTAssertEqual(factor(1000, 1), 1.0)
    }

    func testAnUnknownDistanceGivesNoZoom() {
        XCTAssertEqual(factor(-1, 70), 1.0)
        XCTAssertEqual(factor(0, 70), 1.0)
        XCTAssertEqual(factor(-200, 70), 1.0)
        XCTAssertEqual(factor(.nan, 70), 1.0)
        XCTAssertEqual(factor(.infinity, 70), 1.0)
    }

    func testABadFieldOfViewGivesNoZoom() {
        for fov in [0, 0.99, 179.01, 180, 360, -70, .nan, .infinity, -.infinity] {
            XCTAssertEqual(factor(200, fov), 1.0, "field of view \(fov)")
            XCTAssertNil(ScanZoom.neededDistanceMm(fieldOfViewDegrees: fov))
        }
    }

    func testTheCameraRangeIsKept() {
        XCTAssertEqual(ScanZoom.fit(1.5, minAvailable: 1, maxAvailable: 16), 1.5)
        XCTAssertEqual(ScanZoom.fit(2.0, minAvailable: 1, maxAvailable: 1.5), 1.5)
        XCTAssertEqual(ScanZoom.fit(1.0, minAvailable: 1.2, maxAvailable: 4), 1.2)
    }

    func testABrokenCameraRangeLeavesTheCameraAsItIs() {
        XCTAssertNil(ScanZoom.fit(1.5, minAvailable: 2, maxAvailable: 1))
        XCTAssertNil(ScanZoom.fit(1.5, minAvailable: 0, maxAvailable: 4))
        XCTAssertNil(ScanZoom.fit(1.5, minAvailable: .nan, maxAvailable: 4))
        XCTAssertNil(ScanZoom.fit(1.5, minAvailable: 1, maxAvailable: .infinity))
        XCTAssertNil(ScanZoom.fit(.nan, minAvailable: 1, maxAvailable: 4))
    }
}

final class WordsTests: XCTestCase {
    func testMetres() {
        XCTAssertEqual(Words.metres(cm: 40), "0.4 m")
        XCTAssertEqual(Words.metres(cm: 100), "1.0 m")
        XCTAssertEqual(Words.metres(cm: 1230), "12.3 m")
        XCTAssertEqual(Words.metres(cm: 0), "0.0 m")
        XCTAssertEqual(Words.metres(cm: 44), "0.4 m")
        XCTAssertEqual(Words.metres(cm: 45), "0.5 m")
        XCTAssertEqual(Words.metres(cm: 99), "1.0 m")
    }

    func testTheStripLine() {
        XCTAssertEqual(Words.apart(cm: 40), "About 0.4 m apart")
    }

    func testNoWordTheRepositoryForbids() {
        let all = [
            Words.scanButton, Words.back, Words.cancel, Words.pointAtCode, Words.notOurCode, Words.cameraNotAllowed,
            Words.openSettings, Words.noCamera, Words.cannotMeasure, Words.measuring, Words.peerMissing,
            Words.pageDidNotLoad, Words.tryAgain, Words.apart(cm: 40),
        ]
        let forbidden = ["verified", "verify", "proof", "human", "real person", "trusted", "certified", "\u{2014}"]
        for line in all {
            for word in forbidden {
                XCTAssertFalse(line.lowercased().contains(word), "\(line) says \(word)")
            }
        }
    }
}

final class FormBodyTests: XCTestCase {
    func testBase64CharactersArePercentEncoded() {
        XCTAssertEqual(FormBody.encode([("token", "ab+c/d==")]), "token=ab%2Bc%2Fd%3D%3D")
    }

    func testAnEncodedTokenComesBackTheSame() {
        let token = Data((0 ... 255).map { UInt8($0) }).base64EncodedString()
        let body = FormBody.encode([("token", token)])
        XCTAssertFalse(body.dropFirst("token=".count).contains("+"))
        XCTAssertFalse(body.dropFirst("token=".count).contains("/"))
        XCTAssertFalse(body.dropFirst("token=".count).contains("="))
        var parts = URLComponents()
        parts.percentEncodedQuery = body
        XCTAssertEqual(parts.queryItems?.first?.value, token)
    }

    func testNumbersAndSpaces() {
        XCTAssertEqual(FormBody.encode([("cm", "42")]), "cm=42")
        XCTAssertEqual(FormBody.encode([("a b", "c&d")]), "a+b=c%26d")
        XCTAssertEqual(FormBody.encode([("a", "1"), ("b", "é")]), "a=1&b=%C3%A9")
    }
}

final class LinkRouteTests: XCTestCase {
    private func route(_ text: String) -> LinkRoute {
        LinkRoute.decide(URL(string: text)!, base: base)
    }

    func testOurOwnPagesStayInTheApp() {
        XCTAssertEqual(route("https://thomas.pdelfino.workers.dev/"), .inApp)
        XCTAssertEqual(route("https://thomas.pdelfino.workers.dev/stamps/abc"), .inApp)
        XCTAssertEqual(route("about:blank"), .inApp)
    }

    func testOtherSitesGoToSafari() {
        XCTAssertEqual(route("https://example.com/"), .system)
        XCTAssertEqual(route("https://thomas.pdelfino.workers.dev.evil.com/"), .system)
        XCTAssertEqual(route("http://thomas.pdelfino.workers.dev/"), .system)
        XCTAssertEqual(route("https://www.linkedin.com/in/someone"), .system)
    }

    func testTheShareButtonsGoToTheSystem() {
        XCTAssertEqual(route("sms:?&body=hello"), .system)
        XCTAssertEqual(route("mailto:?subject=a&body=b"), .system)
        XCTAssertEqual(route("https://wa.me/?text=hello"), .system)
        XCTAssertEqual(route("tel:+15555550100"), .system)
    }

    func testScriptAndLocalAddressesAreBlocked() {
        XCTAssertEqual(route("javascript:alert(1)"), .block)
        XCTAssertEqual(route("data:text/html,hi"), .block)
        XCTAssertEqual(route("file:///etc/hosts"), .block)
    }
}

final class NearReplyTests: XCTestCase {
    func testAFullReply() {
        let data = Data(#"{"peer_token":"QUJD","mine_cm":42,"peer_cm":40.0}"#.utf8)
        XCTAssertEqual(NearReply.decode(data), NearReply(peerToken: "QUJD", mineCm: 42, peerCm: 40))
    }

    func testAnEmptyReply() {
        let data = Data(#"{"peer_token":null,"mine_cm":null,"peer_cm":null}"#.utf8)
        XCTAssertEqual(NearReply.decode(data), NearReply(peerToken: nil, mineCm: nil, peerCm: nil))
    }

    func testAPageIsNoReply() {
        XCTAssertNil(NearReply.decode(Data("<!doctype html>".utf8)))
    }

    func testOutcomes() {
        XCTAssertEqual(NearOutcome.of(status: 200), .ok)
        XCTAssertEqual(NearOutcome.of(status: 204), .ok)
        XCTAssertEqual(NearOutcome.of(status: 404), .stop)
        XCTAssertEqual(NearOutcome.of(status: 400), .stop)
        XCTAssertEqual(NearOutcome.of(status: 303), .later)
        XCTAssertEqual(NearOutcome.of(status: 403), .later)
        XCTAssertEqual(NearOutcome.of(status: 500), .later)
        XCTAssertEqual(NearOutcome.of(status: nil), .later)
    }
}

final class CookieRulesTests: XCTestCase {
    private func cookie(_ name: String, domain: String, path: String = "/", secure: Bool = true,
                        expires: Date? = nil) -> HTTPCookie {
        var properties: [HTTPCookiePropertyKey: Any] = [
            .name: name, .value: "v", .domain: domain, .path: path,
        ]
        if secure { properties[.secure] = "TRUE" }
        if let expires { properties[.expires] = expires }
        return HTTPCookie(properties: properties)!
    }

    private let url = URL(string: "https://thomas.pdelfino.workers.dev/stamps/abc/near")!

    func testOnlyOurHostsCookiesAreSent() {
        let cookies = [
            cookie("ours", domain: "thomas.pdelfino.workers.dev"),
            cookie("other", domain: "example.com"),
            cookie("lookalike", domain: "thomas.pdelfino.workers.dev.evil.com"),
            cookie("parent", domain: ".workers.dev"),
        ]
        XCTAssertEqual(CookieRules.header(from: cookies, for: url), "ours=v; parent=v")
    }

    func testAnExpiredCookieIsNotSent() {
        let cookies = [cookie("old", domain: "thomas.pdelfino.workers.dev", expires: Date(timeIntervalSince1970: 0))]
        XCTAssertNil(CookieRules.header(from: cookies, for: url))
    }

    func testASecureCookieIsNotSentOverHttp() {
        let cookies = [cookie("s", domain: "localhost")]
        XCTAssertNil(CookieRules.header(from: cookies, for: URL(string: "http://localhost:8787/stamps/a/near")!))
    }

    func testThePathMustMatch() {
        let cookies = [
            cookie("root", domain: "thomas.pdelfino.workers.dev", path: "/"),
            cookie("stamps", domain: "thomas.pdelfino.workers.dev", path: "/stamps"),
            cookie("me", domain: "thomas.pdelfino.workers.dev", path: "/me"),
            cookie("stampsx", domain: "thomas.pdelfino.workers.dev", path: "/stampsx"),
        ]
        XCTAssertEqual(CookieRules.header(from: cookies, for: url), "root=v; stamps=v")
    }

    func testNoCookieNoHeader() {
        XCTAssertNil(CookieRules.header(from: [], for: url))
    }
}
