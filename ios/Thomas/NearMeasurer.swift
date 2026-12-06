// On the page of a stamp, the two phones measure the distance between them by radio
// (Nearby Interaction, the ultra-wideband chip) and each sends its own reading to the web app.
// The distance never gates a stamp. The page itself is not touched: no script goes into it.

import Foundation
import NearbyInteraction
import WebKit

@MainActor
final class NearMeasurer: NSObject, ObservableObject {
    enum State: Equatable {
        case hidden
        case unsupported
        case measuring
        case apart(cm: Int)
        case peerMissing
    }

    static let pollSeconds: UInt64 = 2

    @Published private(set) var state: State = .hidden

    /// The line the strip above the page shows, or nil for no strip.
    var line: String? {
        switch state {
        case .hidden: return nil
        case .unsupported: return Words.cannotMeasure
        case .measuring: return Words.measuring
        case let .apart(cm): return Words.apart(cm: cm)
        case .peerMissing: return Words.peerMissing
        }
    }

    private let client: NearClient
    private var stampId: String?
    private var session: NISession?
    private var poller: Task<Void, Never>?
    /// A steady clock: a change of the phone's time does not move it.
    private var startedAt = ContinuousClock.now
    /// Advanced by start() and stop(). An answer that comes back after either is dropped.
    private var generation = 0
    private var tokenSent = false
    private var peerSeen = false
    private var usedPeerToken: String?
    private var retries = 0
    private var tracker = DistanceTracker()

    init(client: NearClient) {
        self.client = client
    }

    /// Called whenever the web view's address changes. Starts on /stamps/<id>, stops anywhere else.
    func follow(_ url: URL?) {
        let id = StampPage.id(from: url, base: client.base)
        if id == stampId { return }
        stop()
        state = .hidden
        stampId = id
        guard id != nil else { return }
        guard NISession.deviceCapabilities.supportsPreciseDistanceMeasurement else {
            state = .unsupported
            return
        }
        start()
    }

    private func start() {
        generation += 1
        startedAt = ContinuousClock.now
        retries = 0
        tracker = DistanceTracker()
        peerSeen = false
        state = .measuring
        guard makeSession() else { return stopQuietly() }
        poller = Task { [weak self] in
            while !Task.isCancelled {
                guard let self else { return }
                await self.turn()
                try? await Task.sleep(nanoseconds: NearMeasurer.pollSeconds * 1_000_000_000)
            }
        }
    }

    /// A new radio session. Its discovery token is sent at the next turn.
    private func makeSession() -> Bool {
        let old = session
        session = nil
        old?.invalidate()
        let fresh = NISession()
        fresh.delegate = self
        fresh.delegateQueue = .main
        guard fresh.discoveryToken != nil else {
            fresh.invalidate()
            return false
        }
        session = fresh
        tokenSent = false
        usedPeerToken = nil
        return true
    }

    /// One turn of the poll, every two seconds.
    /// After each await the generation is checked first: if the page left the stamp, or came back to it
    /// with a new session, while a request was out, its answer is dropped and nothing is read or written.
    private func turn() async {
        let asked = generation
        guard let stamp = stampId, let asking = session else { return }
        switch NearClock.decide(elapsed: secondsSinceStart(), peerSeen: peerSeen) {
        case .end: return finish()
        case .waitingForPeer: if state == .measuring { state = .peerMissing }
        case .go: break
        }
        if !tokenSent {
            guard let token = asking.discoveryToken, let encoded = NearMeasurer.encode(token) else {
                return stopQuietly()
            }
            let outcome = await client.sendToken(stamp: stamp, base64Token: encoded)
            guard asked == generation else { return }
            switch outcome {
            // Marked as sent only when it is still this session's token. A session made again while
            // the request was out has a new token, which goes at the next turn.
            case .ok: if session === asking { tokenSent = true }
            case .stop: return stopQuietly()
            case .later: return
            }
        }
        let (outcome, reply) = await client.read(stamp: stamp)
        guard asked == generation, let session else { return }
        switch outcome {
        case .stop: return stopQuietly()
        case .later: return
        case .ok: break
        }
        // A new token from the other phone (its app restarted its session) is run again.
        guard let peerText = reply?.peerToken, peerText != usedPeerToken else { return }
        guard let peer = NearMeasurer.decode(peerText) else { return }
        peerSeen = true
        usedPeerToken = peerText
        // The other phone came late: the strip goes back to measuring.
        if state == .peerMissing { state = .measuring }
        session.run(NINearbyPeerConfiguration(peerToken: peer))
    }

    private func secondsSinceStart() -> TimeInterval {
        let parts = startedAt.duration(to: .now).components
        return TimeInterval(parts.seconds) + TimeInterval(parts.attoseconds) / 1e18
    }

    private func sendDistance(_ cm: Int) {
        guard let stamp = stampId else { return }
        let asked = generation
        Task { [weak self] in
            guard let self else { return }
            let outcome = await self.client.sendDistance(stamp: stamp, cm: cm)
            guard asked == self.generation else { return }
            // The value counts as sent only once the server took it.
            switch outcome {
            case .ok: self.tracker.sendSucceeded(cm)
            case .stop: self.stopQuietly()
            case .later: self.tracker.sendFailed(cm)
            }
        }
    }

    /// Ends the radio and the poll. The last distance, or the line that the other phone did not come,
    /// stays on the strip.
    private func finish() {
        stop()
        switch state {
        case .apart, .peerMissing: return
        default: state = .hidden
        }
    }

    /// 400 or 404 from a near route, or a session that cannot start: no strip, nothing more.
    private func stopQuietly() {
        stop()
        state = .hidden
    }

    private func stop() {
        generation += 1
        poller?.cancel()
        poller = nil
        // Forget the session before invalidating it, so its own invalidation is not taken for a failure.
        let old = session
        session = nil
        old?.invalidate()
    }

    // MARK: tokens

    /// The discovery token archived with secure coding, then base64.
    static func encode(_ token: NIDiscoveryToken) -> String? {
        guard let data = try? NSKeyedArchiver.archivedData(withRootObject: token, requiringSecureCoding: true) else {
            return nil
        }
        return data.base64EncodedString()
    }

    static func decode(_ text: String) -> NIDiscoveryToken? {
        guard text.count <= 4096, let data = Data(base64Encoded: text) else { return nil }
        return try? NSKeyedUnarchiver.unarchivedObject(ofClass: NIDiscoveryToken.self, from: data)
    }

    // MARK: delegate work, on the main queue

    /// A reading counts only when it comes from the current session, never from one already replaced.
    fileprivate func received(_ objects: [NINearbyObject], from updating: NISession) {
        guard updating === session, let metres = objects.compactMap(\.distance).first else { return }
        if let cm = tracker.add(metres: Double(metres)) { sendDistance(cm) }
        if let cm = tracker.latestCm { state = .apart(cm: cm) }
    }

    fileprivate func suspensionEnded(_ ended: NISession) {
        guard ended === session, let config = ended.configuration else { return }
        ended.run(config)
    }

    /// The other phone was lost. After a timeout (its app was away for a moment) the session runs again
    /// with the same configuration, as in Apple's sample. When the other phone ended its session, nothing:
    /// its new token reaches this phone through the poll.
    fileprivate func removed(from removing: NISession, reason: NINearbyObject.RemovalReason) {
        guard reason == .timeout, removing === session, let config = removing.configuration else { return }
        removing.run(config)
    }

    fileprivate func invalidated(_ gone: NISession, error: Error) {
        guard gone === session else { return }
        session = nil
        let refused = (error as? NIError)?.code == .userDidNotAllow
        if !refused, retries < 1, stampId != nil, makeSession() {
            retries += 1
            return
        }
        finish()
    }
}

extension NearMeasurer: NISessionDelegate {
    nonisolated func session(_ session: NISession, didUpdate nearbyObjects: [NINearbyObject]) {
        MainActor.assumeIsolated { self.received(nearbyObjects, from: session) }
    }

    nonisolated func session(
        _ session: NISession,
        didRemove nearbyObjects: [NINearbyObject],
        reason: NINearbyObject.RemovalReason
    ) {
        MainActor.assumeIsolated { self.removed(from: session, reason: reason) }
    }

    nonisolated func sessionWasSuspended(_ session: NISession) {
        // The system pauses the radio (the app went to the background). It comes back on its own.
    }

    nonisolated func sessionSuspensionEnded(_ session: NISession) {
        MainActor.assumeIsolated { self.suspensionEnded(session) }
    }

    nonisolated func session(_ session: NISession, didInvalidateWith error: Error) {
        MainActor.assumeIsolated { self.invalidated(session, error: error) }
    }
}
