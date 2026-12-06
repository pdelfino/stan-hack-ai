// The rules of the prototype: the four characters, the QR text, the made-up distance and the words.
// Nothing here is saved and nothing goes on the network.

import Foundation

enum ProtoWords {
    static let appName = "Thomas"
    static let banner = "Prototype: nothing is saved, and the distance is simulated."
    static let showCode = "Show my code"
    static let scanCode = "Scan their code"
    static let otherPhoneScans = "The other phone scans this."
    static let readAloud = "Read these aloud. Do they match the other phone?"
    static let matches = "The code matches"
    static let metInPerson = "Met in person"
    static let startAgain = "Start again"
    static let back = "Back"
    static let pointAtCode = "Point the camera at the code on the other phone."
    static let notOurCode = "This code is not from the prototype. Keep scanning."
    static let cameraNotAllowed = "The camera is not allowed for this app. You can allow it in Settings."
    static let openSettings = "Open Settings"
    static let noCamera = "There is no camera to use here."

    /// "The two phones are about 0.4 m apart".
    static func apart(cm: Int) -> String {
        "The two phones are about \(metres(cm: cm)) apart"
    }

    /// Centimetres as metres with one decimal, rounded half up: 40 is "0.4 m".
    static func metres(cm: Int) -> String {
        let tenths = (max(0, cm) + 5) / 10
        return "\(tenths / 10).\(tenths % 10) m"
    }
}

enum ProtoCode {
    /// Letters and digits that are hard to mix up when read aloud: no I, O, 0 or 1.
    static let alphabet = Array("ABCDEFGHJKLMNPQRSTUVWXYZ23456789")
    static let prefix = "thomas-prototype:"
    static let length = 4

    static func random() -> String {
        String((0..<length).map { _ in alphabet.randomElement()! })
    }

    static func qrText(_ code: String) -> String {
        prefix + code
    }

    /// The four characters of a scanned code, or nil when the code is not from the prototype.
    static func parse(_ text: String) -> String? {
        guard text.hasPrefix(prefix) else { return nil }
        let code = String(text.dropFirst(prefix.count))
        guard code.count == length, code.allSatisfy({ alphabet.contains($0) }) else { return nil }
        return code
    }
}

enum ProtoDistance {
    static let lowCm = 30
    static let highCm = 60

    /// One gentle step of the made-up distance: at most 3 cm, kept between 0.3 m and 0.6 m.
    static func next(after cm: Int) -> Int {
        min(highCm, max(lowCm, cm + Int.random(in: -3...3)))
    }
}
