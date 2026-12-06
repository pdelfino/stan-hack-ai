// A prototype of the stamp of Thomas on two phones, as its own small app.
// Plain SwiftUI: no web view, no network, nothing saved. The distance is made up, and every screen says so.

import CoreImage
import CoreImage.CIFilterBuiltins
import SwiftUI
import UIKit

@main
struct PrototypeApp: App {
    var body: some Scene {
        WindowGroup {
            PrototypeRoot()
        }
    }
}

let ink = Color(red: 0x1A / 255, green: 0x17 / 255, blue: 0x14 / 255)
let paper = Color("Paper")

enum ProtoStep: Equatable {
    case start
    case showing(String)
    case scanning
    case read(String)
    case stamp(String, Date)
}

struct PrototypeRoot: View {
    @State private var step = ProtoStep.start

    var body: some View {
        VStack(spacing: 0) {
            PrototypeBanner()
            Group {
                switch step {
                case .start:
                    StartScreen(
                        onShow: { step = .showing(ProtoCode.random()) },
                        onScan: { step = .scanning }
                    )
                case .showing(let code):
                    CodeScreen(code: code, onMatch: { step = .stamp(code, Date()) }, onBack: { step = .start })
                case .scanning:
                    ProtoScannerScreen(onFound: { step = .read($0) }, onBack: { step = .start })
                case .read(let code):
                    ReadScreen(code: code, onMatch: { step = .stamp(code, Date()) }, onBack: { step = .start })
                case .stamp(let code, let time):
                    StampScreen(code: code, time: time, onAgain: { step = .start })
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .background(paper.ignoresSafeArea())
        .foregroundStyle(ink)
        .preferredColorScheme(.light)
    }
}

/// The band at the top of every screen. It has no close button.
struct PrototypeBanner: View {
    var body: some View {
        Text(ProtoWords.banner)
            .font(.footnote.weight(.semibold))
            .foregroundStyle(ink)
            .multilineTextAlignment(.center)
            .frame(maxWidth: .infinity)
            .padding(.horizontal, 16)
            .padding(.vertical, 10)
            .background(Color(red: 0.98, green: 0.82, blue: 0.35))
            .accessibilityIdentifier("prototype-banner")
    }
}

struct StartScreen: View {
    let onShow: () -> Void
    let onScan: () -> Void

    var body: some View {
        VStack(spacing: 20) {
            Spacer()
            Text(ProtoWords.appName)
                .font(.system(size: 48, weight: .bold, design: .serif))
            Spacer()
            BigButton(title: ProtoWords.showCode, action: onShow)
            BigButton(title: ProtoWords.scanCode, action: onScan)
            Spacer().frame(height: 24)
        }
        .padding(24)
    }
}

struct CodeScreen: View {
    let code: String
    let onMatch: () -> Void
    let onBack: () -> Void

    var body: some View {
        VStack(spacing: 20) {
            Spacer()
            CodeText(code: code)
            if let image = qrImage(ProtoCode.qrText(code)) {
                Image(uiImage: image)
                    .interpolation(.none)
                    .resizable()
                    .scaledToFit()
                    .frame(width: 220, height: 220)
                    .padding(12)
                    .background(Color.white)
                    .accessibilityLabel("QR code")
            }
            Text(ProtoWords.otherPhoneScans)
                .font(.title3)
            Spacer()
            BigButton(title: ProtoWords.matches, action: onMatch)
            Button(ProtoWords.back, action: onBack)
                .tint(ink)
        }
        .padding(24)
    }
}

struct ReadScreen: View {
    let code: String
    let onMatch: () -> Void
    let onBack: () -> Void

    var body: some View {
        VStack(spacing: 20) {
            Spacer()
            CodeText(code: code)
            Text(ProtoWords.readAloud)
                .font(.title3)
                .multilineTextAlignment(.center)
            Spacer()
            BigButton(title: ProtoWords.matches, action: onMatch)
            Button(ProtoWords.back, action: onBack)
                .tint(ink)
        }
        .padding(24)
    }
}

struct StampScreen: View {
    let code: String
    let time: Date
    let onAgain: () -> Void

    @State private var cm = 40
    private let tick = Timer.publish(every: 1.2, on: .main, in: .common).autoconnect()

    var body: some View {
        VStack(spacing: 0) {
            Text(ProtoWords.apart(cm: cm))
                .font(.subheadline)
                .foregroundStyle(Color.white)
                .frame(maxWidth: .infinity)
                .padding(.vertical, 10)
                .background(ink)
                .animation(.easeInOut, value: cm)
            VStack(spacing: 20) {
                Spacer()
                Text(ProtoWords.metInPerson)
                    .font(.system(size: 40, weight: .bold, design: .serif))
                CodeText(code: code)
                Text(time.formatted(.dateTime.day().month(.wide).year().hour().minute()))
                    .font(.title3)
                Spacer()
                BigButton(title: ProtoWords.startAgain, action: onAgain)
            }
            .padding(24)
        }
        .onReceive(tick) { _ in cm = ProtoDistance.next(after: cm) }
    }
}

struct CodeText: View {
    let code: String

    var body: some View {
        Text(code)
            .font(.system(size: 64, weight: .bold, design: .monospaced))
            .kerning(8)
            .accessibilityLabel(code.map(String.init).joined(separator: " "))
    }
}

struct BigButton: View {
    let title: String
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Text(title)
                .font(.headline)
                .frame(maxWidth: .infinity)
                .padding(.vertical, 16)
                .foregroundStyle(paper)
                .background(ink, in: RoundedRectangle(cornerRadius: 12))
        }
    }
}

/// A sharp QR code for the text, made on the phone by CoreImage.
func qrImage(_ text: String) -> UIImage? {
    let filter = CIFilter.qrCodeGenerator()
    filter.message = Data(text.utf8)
    filter.correctionLevel = "M"
    guard let output = filter.outputImage?.transformed(by: CGAffineTransform(scaleX: 10, y: 10)),
          let cg = CIContext().createCGImage(output, from: output.extent)
    else { return nil }
    return UIImage(cgImage: cg)
}
