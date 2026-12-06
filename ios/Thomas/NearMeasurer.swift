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
    static let peerWaitSeconds: TimeInterval = 60
    static let maxSeconds: TimeInterval = 300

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
    private var startedAt = Date()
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
        startedAt = Date()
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
    private func turn() async {
        guard let stamp = stampId, session != nil else { return }
        let elapsed = Date().timeIntervalSince(startedAt)
        if elapsed > NearMeasurer.maxSeconds { return finish() }
        if !peerSeen && elapsed > NearMeasurer.peerWaitSeconds {
            stop()
            state = .peerMissing
            return
        }
        if !tokenSent {
            guard let token = session?.discoveryToken, let encoded = NearMeasurer.encode(token) else {
                return stopQuietly()
            }
            switch await client.sendToken(stamp: stamp, base64Token: encoded) {
            case .ok: tokenSent = true
            case .stop: return stopQuietly()
            case .later: return
            }
        }
        guard stamp == stampId else { return }
        let (outcome, reply) = await client.read(stamp: stamp)
        guard stamp == stampId, let session else { return }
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
        session.run(NINearbyPeerConfiguration(peerToken: peer))
    }

    private func sendDistance(_ cm: Int) {
        guard let stamp = stampId else { return }
        Task { [weak self] in
            guard let self else { return }
            switch await self.client.sendDistance(stamp: stamp, cm: cm) {
            case .ok: break
            case .stop: if stamp == self.stampId { self.stopQuietly() }
            case .later: if stamp == self.stampId { self.tracker.sendFailed() }
            }
        }
    }

    /// Ends the radio and the poll. The last distance stays on the strip.
    private func finish() {
        stop()
        if case .apart = state { return }
        state = .hidden
    }

    /// 400 or 404 from a near route, or a session that cannot start: no strip, nothing more.
    private func stopQuietly() {
        stop()
        state = .hidden
    }

    private func stop() {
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

    fileprivate func received(_ objects: [NINearbyObject]) {
        guard session != nil, let metres = objects.compactMap(\.distance).first else { return }
        if let cm = tracker.add(metres: Double(metres)) { sendDistance(cm) }
        if let cm = tracker.latestCm { state = .apart(cm: cm) }
    }

    fileprivate func suspensionEnded(_ ended: NISession) {
        guard ended === session, let config = ended.configuration else { return }
        ended.run(config)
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
        MainActor.assumeIsolated { self.received(nearbyObjects) }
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
