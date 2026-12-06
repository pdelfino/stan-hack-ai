// The scanner: the camera reads QR codes and nothing else. It keeps no frame and no picture:
// the only output is the text of a code, which is checked by ScanRule and then dropped.

import AVFoundation
import SwiftUI
import UIKit

struct ScannerScreen: View {
    let base: BaseAddress
    let onFound: (URL) -> Void
    let onCancel: () -> Void

    @State private var message = Words.pointAtCode
    @State private var cameraRefused = false

    var body: some View {
        ZStack(alignment: .bottom) {
            Color.black.ignoresSafeArea()
            ScannerView(
                base: base,
                onFound: onFound,
                onMessage: { text, refused in
                    message = text
                    cameraRefused = refused
                }
            )
            .ignoresSafeArea()
            VStack(spacing: 12) {
                Text(message)
                    .font(.body)
                    .foregroundStyle(.white)
                    .multilineTextAlignment(.center)
                    .padding(.horizontal, 24)
                if cameraRefused, let settings = URL(string: UIApplication.openSettingsURLString) {
                    Button(Words.openSettings) { UIApplication.shared.open(settings) }
                        .buttonStyle(.borderedProminent)
                }
                Button(Words.cancel, action: onCancel)
                    .buttonStyle(.bordered)
                    .tint(.white)
            }
            .padding(.bottom, 32)
        }
    }
}

struct ScannerView: UIViewControllerRepresentable {
    let base: BaseAddress
    let onFound: (URL) -> Void
    let onMessage: (String, Bool) -> Void

    func makeUIViewController(context: Context) -> ScannerController {
        ScannerController(base: base, onFound: onFound, onMessage: onMessage)
    }

    func updateUIViewController(_ controller: ScannerController, context: Context) {}
}

final class ScannerController: UIViewController, AVCaptureMetadataOutputObjectsDelegate {
    private let base: BaseAddress
    private let onFound: (URL) -> Void
    private let onMessage: (String, Bool) -> Void
    private let capture = AVCaptureSession()
    private let queue = DispatchQueue(label: "scanner.capture")
    private var preview: AVCaptureVideoPreviewLayer?
    private var done = false
    private var configured = false

    init(base: BaseAddress, onFound: @escaping (URL) -> Void, onMessage: @escaping (String, Bool) -> Void) {
        self.base = base
        self.onFound = onFound
        self.onMessage = onMessage
        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { nil }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        switch AVCaptureDevice.authorizationStatus(for: .video) {
        case .authorized:
            begin()
        case .notDetermined:
            AVCaptureDevice.requestAccess(for: .video) { [weak self] granted in
                DispatchQueue.main.async {
                    if granted { self?.begin() } else { self?.onMessage(Words.cameraNotAllowed, true) }
                }
            }
        default:
            onMessage(Words.cameraNotAllowed, true)
        }
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        let capture = self.capture
        queue.async { if capture.isRunning { capture.stopRunning() } }
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        preview?.frame = view.bounds
    }

    private func begin() {
        if !configured {
            guard let camera = AVCaptureDevice.default(for: .video),
                  let input = try? AVCaptureDeviceInput(device: camera),
                  capture.canAddInput(input)
            else {
                onMessage(Words.noCamera, false)
                return
            }
            capture.beginConfiguration()
            capture.addInput(input)
            // Metadata only: no video data output and no photo output, so no frame reaches this app.
            let output = AVCaptureMetadataOutput()
            guard capture.canAddOutput(output) else {
                capture.commitConfiguration()
                onMessage(Words.noCamera, false)
                return
            }
            capture.addOutput(output)
            output.setMetadataObjectsDelegate(self, queue: .main)
            output.metadataObjectTypes = output.availableMetadataObjectTypes.contains(.qr) ? [.qr] : []
            capture.commitConfiguration()
            zoomForCloseCodes(camera)
            let layer = AVCaptureVideoPreviewLayer(session: capture)
            layer.videoGravity = .resizeAspectFill
            layer.frame = view.bounds
            view.layer.addSublayer(layer)
            preview = layer
            configured = true
        }
        let capture = self.capture
        queue.async { if !capture.isRunning { capture.startRunning() } }
    }

    /// Zooms in a little when the camera cannot focus close, so the person holds the phone further from
    /// the code (ScanZoom). If the camera cannot be locked, it stays as it is: the scanner still works.
    private func zoomForCloseCodes(_ camera: AVCaptureDevice) {
        let wanted = ScanZoom.factor(
            minimumFocusDistanceMm: Double(camera.minimumFocusDistance),
            fieldOfViewDegrees: Double(camera.activeFormat.videoFieldOfView)
        )
        guard let factor = ScanZoom.fit(
            wanted,
            minAvailable: Double(camera.minAvailableVideoZoomFactor),
            maxAvailable: Double(camera.maxAvailableVideoZoomFactor)
        ) else { return }
        do {
            try camera.lockForConfiguration()
        } catch {
            return
        }
        camera.videoZoomFactor = CGFloat(factor)
        camera.unlockForConfiguration()
    }

    func metadataOutput(
        _ output: AVCaptureMetadataOutput,
        didOutput metadataObjects: [AVMetadataObject],
        from connection: AVCaptureConnection
    ) {
        guard !done else { return }
        for object in metadataObjects {
            guard let code = object as? AVMetadataMachineReadableCodeObject, code.type == .qr,
                  let text = code.stringValue
            else { continue }
            if let url = ScanRule.accept(text, base: base) {
                done = true
                let capture = self.capture
                queue.async { capture.stopRunning() }
                onFound(url)
                return
            }
            onMessage(Words.notOurCode, false)
        }
    }
}
