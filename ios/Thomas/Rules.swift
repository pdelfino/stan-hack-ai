// The rules of the app that need no camera, no radio and no network.
// Plain types, so ThomasTests can check every one of them on the simulator.

import Foundation

/// Names, in one place. They mirror src/brand.ts of the web app.
enum Brand {
    static let appName = "Thomas"
    /// The address the app opens when Info.plist has none or a broken one.
    static let defaultBaseURL = "https://thomas.pdelfino.workers.dev"
}

/// Every sentence the app shows. Plain words, short sentences.
enum Words {
    static let scanButton = "Scan a code"
    static let back = "Back"
    static let cancel = "Cancel"
    static let pointAtCode = "Point the camera at a code."
    static let notOurCode = "This code is not for this app. Keep scanning."
    static let cameraNotAllowed = "The camera is not allowed for this app. You can allow it in Settings."
    static let openSettings = "Open Settings"
    static let noCamera = "There is no camera to use here."
    static let cannotMeasure = "This phone cannot measure distance."
    static let measuring = "Measuring how far apart the two phones are"
    static let peerMissing = "The other phone is not using the app. The stamp works the same."
    static let pageDidNotLoad = "The page did not load. Check the connection and try again."
    static let tryAgain = "Try again"

    /// "About 0.4 m apart".
    static func apart(cm: Int) -> String {
        "About \(metres(cm: cm)) apart"
    }

    /// Centimetres as metres with one decimal, rounded half up: 40 is "0.4 m", 100 is "1.0 m", 1230 is "12.3 m".
    /// Integer arithmetic, so no locale and no binary fraction changes the digit.
    static func metres(cm: Int) -> String {
        let tenths = (max(0, cm) + 5) / 10
        return "\(tenths / 10).\(tenths % 10) m"
    }
}

/// The base address of the web app: a scheme, a host and a port, nothing else.
struct BaseAddress: Equatable {
    let scheme: String
    let host: String
    let port: Int

    init?(string: String) {
        guard let parts = URLComponents(string: string.trimmingCharacters(in: .whitespacesAndNewlines)),
              let scheme = parts.scheme?.lowercased(), scheme == "https" || scheme == "http",
              let host = parts.host?.lowercased(), !host.isEmpty,
              parts.user == nil, parts.password == nil,
              parts.query == nil, parts.fragment == nil,
              parts.percentEncodedPath.isEmpty || parts.percentEncodedPath == "/"
        else { return nil }
        self.scheme = scheme
        self.host = host
        self.port = parts.port ?? BaseAddress.defaultPort(scheme)
    }

    /// Reads ThomasBaseURL from Info.plist, or the public address when it is missing or broken.
    static func fromBundle(_ bundle: Bundle = .main) -> BaseAddress {
        if let text = bundle.object(forInfoDictionaryKey: "ThomasBaseURL") as? String,
           let base = BaseAddress(string: text) {
            return base
        }
        return BaseAddress(string: Brand.defaultBaseURL)!
    }

    static func defaultPort(_ scheme: String) -> Int {
        scheme == "https" ? 443 : 80
    }

    /// The origin the way a browser writes it: "https://host" or "http://host:8787".
    var origin: String {
        port == BaseAddress.defaultPort(scheme) ? "\(scheme)://\(host)" : "\(scheme)://\(host):\(port)"
    }

    var homeURL: URL { URL(string: origin + "/")! }

    /// An address on this origin. The path must already be percent-encoded.
    func url(path: String) -> URL? {
        URL(string: origin + path)
    }

    /// True when the URL has exactly this scheme, host and port, and carries no user name or password.
    func isSameOrigin(_ url: URL) -> Bool {
        guard let parts = URLComponents(url: url, resolvingAgainstBaseURL: false),
              let scheme = parts.scheme?.lowercased(),
              let host = parts.host?.lowercased(),
              parts.user == nil, parts.password == nil
        else { return false }
        return scheme == self.scheme && host == self.host && (parts.port ?? BaseAddress.defaultPort(scheme)) == port
    }
}

/// Path segments the way the server's route table reads them: split on "/", empty parts dropped.
private func segments(_ percentEncodedPath: String) -> [String] {
    percentEncodedPath.split(separator: "/", omittingEmptySubsequences: true).map(String.init)
}

private func matches(_ text: String, allowed: CharacterSet, maxLength: Int) -> Bool {
    guard !text.isEmpty, text.count <= maxLength else { return false }
    return text.unicodeScalars.allSatisfy { allowed.contains($0) }
}

/// Which scanned codes the app opens.
enum ScanRule {
    /// The first path segment of each kind of code the web app draws:
    /// /c/:code (the door of an event), /s/:code (a stamp), /link/:code (one account on a second device,
    /// drawn by the page /me/device).
    static let kinds: Set<String> = ["c", "s", "link"]

    /// The characters of a signed code (src/lib/codes.ts): base64url parts joined by ".". Nothing percent-encoded.
    private static let codeCharacters = CharacterSet(charactersIn:
        "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_.~")

    /// The URL to load for a scanned text, or nil when the app must refuse it.
    /// Accepted: our origin exactly, no user name or password, no query, no fragment,
    /// and a path of the form /<kind>/<code>. The URL returned is rebuilt from the base address.
    static func accept(_ scanned: String, base: BaseAddress) -> URL? {
        let text = scanned.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let parts = URLComponents(string: text),
              let url = parts.url,
              base.isSameOrigin(url),
              parts.query == nil, parts.fragment == nil
        else { return nil }
        let path = segments(parts.percentEncodedPath)
        guard path.count == 2, kinds.contains(path[0]),
              matches(path[1], allowed: codeCharacters, maxLength: 512),
              path[1] != ".", path[1] != ".."
        else { return nil }
        return base.url(path: "/\(path[0])/\(path[1])")
    }
}

/// The stamp a page belongs to.
enum StampPage {
    /// Ids are 12 characters of a-z and 2-7 (src/lib/ids.ts). A little looser here, never wider than a path segment.
    private static let idCharacters = CharacterSet(charactersIn:
        "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_")

    /// The id when the URL is the page of one stamp, /stamps/<id>, on our origin. Nil for anything else,
    /// /stamps/<id>/live included: that is a fragment the page polls, not the page.
    static func id(from url: URL?, base: BaseAddress) -> String? {
        guard let url, base.isSameOrigin(url),
              let parts = URLComponents(url: url, resolvingAgainstBaseURL: false)
        else { return nil }
        let path = segments(parts.percentEncodedPath)
        guard path.count == 2, path[0] == "stamps",
              matches(path[1], allowed: idCharacters, maxLength: 64)
        else { return nil }
        return path[1]
    }
}

/// Where a link the page opens should go.
enum LinkRoute: Equatable {
    /// Load it in the app's web view.
    case inApp
    /// Hand it to the system: Safari for another site, Messages for sms:, Mail for mailto:, WhatsApp for wa.me.
    case system
    /// Do nothing.
    case block

    static func decide(_ url: URL, base: BaseAddress) -> LinkRoute {
        guard let scheme = url.scheme?.lowercased() else { return .block }
        switch scheme {
        case "http", "https":
            return base.isSameOrigin(url) ? .inApp : .system
        case "about":
            return .inApp
        case "javascript", "data", "blob", "file":
            return .block
        default:
            return .system
        }
    }
}

/// Turns the phone's distance readings into the few numbers the app sends.
struct DistanceTracker {
    /// The number of readings in one median.
    static let window = 5
    /// A later median is sent only when it is at least this many centimetres smaller than the one sent.
    static let improvementCm = 20
    /// The largest value the server takes.
    static let maxCm = 10_000

    private(set) var readings: [Double] = []
    private(set) var sentCm: Int?
    private var previousSentCm: Int?
    /// The median of the last readings, in whole centimetres, once there are enough of them.
    private(set) var latestCm: Int?

    /// The median of a list: the middle value, or the mean of the two middle values.
    static func median(_ values: [Double]) -> Double? {
        guard !values.isEmpty else { return nil }
        let sorted = values.sorted()
        let middle = sorted.count / 2
        return sorted.count % 2 == 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
    }

    /// Adds one reading in metres. Returns the centimetres to send now, or nil.
    /// The first send is the median of the first five readings; later ones only when 20 cm smaller.
    mutating func add(metres: Double) -> Int? {
        guard metres.isFinite, metres >= 0 else { return nil }
        readings.append(metres)
        if readings.count > DistanceTracker.window { readings.removeFirst(readings.count - DistanceTracker.window) }
        guard readings.count == DistanceTracker.window, let median = DistanceTracker.median(readings) else { return nil }
        let cm = Int((median * 100).rounded())
        latestCm = cm
        guard cm <= DistanceTracker.maxCm else { return nil }
        if let sent = sentCm, cm > sent - DistanceTracker.improvementCm { return nil }
        previousSentCm = sentCm
        sentCm = cm
        return cm
    }

    /// The send of the value last returned by add failed: forget it, so a later median can go.
    mutating func sendFailed() {
        sentCm = previousSentCm
    }
}

/// A body of type application/x-www-form-urlencoded.
enum FormBody {
    /// Characters left as they are. Everything else is percent-encoded; a space becomes "+".
    private static let unreserved = Set("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._*".utf8)

    static func encode(_ fields: [(String, String)]) -> String {
        fields.map { "\(escape($0.0))=\(escape($0.1))" }.joined(separator: "&")
    }

    static func escape(_ text: String) -> String {
        var out = ""
        for byte in text.utf8 {
            if unreserved.contains(byte) {
                out.append(Character(UnicodeScalar(byte)))
            } else if byte == UInt8(ascii: " ") {
                out.append("+")
            } else {
                out.append(String(format: "%%%02X", byte))
            }
        }
        return out
    }
}

/// The reply of GET /stamps/:stamp/near.
struct NearReply: Decodable, Equatable {
    let peerToken: String?
    let mineCm: Double?
    let peerCm: Double?

    enum CodingKeys: String, CodingKey {
        case peerToken = "peer_token"
        case mineCm = "mine_cm"
        case peerCm = "peer_cm"
    }

    static func decode(_ data: Data) -> NearReply? {
        try? JSONDecoder().decode(NearReply.self, from: data)
    }
}

/// What a reply of the near routes means for the measurement.
enum NearOutcome: Equatable {
    case ok
    /// 400 or 404: this person or this stamp cannot use the routes. Stop quietly.
    case stop
    /// Anything else, a lost connection included: try again at the next turn.
    case later

    static func of(status: Int?) -> NearOutcome {
        guard let status else { return .later }
        if (200 ..< 300).contains(status) { return .ok }
        if status == 400 || status == 404 { return .stop }
        return .later
    }
}

/// The Cookie header for a request to the base address, from the cookies of the web view.
enum CookieRules {
    static func header(from cookies: [HTTPCookie], for url: URL, now: Date = Date()) -> String? {
        guard let host = url.host?.lowercased() else { return nil }
        let secure = url.scheme?.lowercased() == "https"
        let path = url.path.isEmpty ? "/" : url.path
        let chosen = cookies.filter { cookie in
            if let expires = cookie.expiresDate, expires <= now { return false }
            if cookie.isSecure && !secure { return false }
            var domain = cookie.domain.lowercased()
            let hostOnly = !domain.hasPrefix(".")
            if !hostOnly { domain.removeFirst() }
            let domainOK = hostOnly ? host == domain : (host == domain || host.hasSuffix("." + domain))
            guard domainOK else { return false }
            let cookiePath = cookie.path.isEmpty ? "/" : cookie.path
            if cookiePath == "/" || path == cookiePath { return true }
            let prefix = cookiePath.hasSuffix("/") ? cookiePath : cookiePath + "/"
            return path.hasPrefix(prefix)
        }
        guard !chosen.isEmpty else { return nil }
        return chosen.map { "\($0.name)=\($0.value)" }.joined(separator: "; ")
    }
}
