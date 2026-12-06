// The camera of the prototype. It reads QR codes only and keeps no frame: the only output is the
// text of a code, which is checked by ProtoCode.parse and then dropped.

import AVFoundation
import SwiftUI
import UIKit

struct ProtoScannerScreen: View {
    let onFound: (String) -> Void
    let onBack: () -> Void

    @State private var message = ProtoWords.pointAtCode
    @State private var refused = false

    var body: some View {
        ZStack(alignment: .bottom) {
            Color.black
            ProtoScannerView(onFound: onFound) { text, wasRefused in
                message = text
                refused = wasRefused
            }
            VStack(spacing: 12) {
                Text(message)
                    .foregroundStyle(.white)
                    .multilineTextAlignment(.center)
                    .padding(.horizontal, 24)
                if refused, let settings = URL(string: UIApplication.openSettingsURLString) {
                    Button(ProtoWords.openSettings) { UIApplication.shared.open(settings) }
                        .buttonStyle(.borderedProminent)
                }
                Button(ProtoWords.back, action: onBack)
                    .buttonStyle(.bordered)
                    .tint(.white)
            }
            .padding(.bottom, 32)
        }
    }
}

struct ProtoScannerView: UIViewControllerRepresentable {
    let onFound: (String) -> Void
    let onMessage: (String, Bool) -> Void

    func makeUIViewController(context: Context) -> ProtoScannerController {
        ProtoScannerController(onFound: onFound, onMessage: onMessage)
    }

    func updateUIViewController(_ controller: ProtoScannerController, context: Context) {}
}

final class ProtoScannerController: UIViewController, AVCaptureMetadataOutputObjectsDelegate {
    private let onFound: (String) -> Void
    private let onMessage: (String, Bool) -> Void
    private let session = AVCaptureSession()
    private let queue = DispatchQueue(label: "prototype.scanner")
    private var preview: AVCaptureVideoPreviewLayer?
    private var configured = false
    private var done = false

    init(onFound: @escaping (String) -> Void, onMessage: @escaping (String, Bool) -> Void) {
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
            start()
        case .notDetermined:
            AVCaptureDevice.requestAccess(for: .video) { [weak self] granted in
                DispatchQueue.main.async {
                    if granted { self?.start() } else { self?.onMessage(ProtoWords.cameraNotAllowed, true) }
                }
            }
        default:
            onMessage(ProtoWords.cameraNotAllowed, true)
        }
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        let session = self.session
        queue.async { if session.isRunning { session.stopRunning() } }
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        preview?.frame = view.bounds
    }

    private func start() {
        if !configured {
            guard let camera = AVCaptureDevice.default(for: .video),
                  let input = try? AVCaptureDeviceInput(device: camera),
                  session.canAddInput(input)
            else {
                onMessage(ProtoWords.noCamera, false)
                return
            }
            let output = AVCaptureMetadataOutput()
            session.beginConfiguration()
            session.addInput(input)
            guard session.canAddOutput(output) else {
                session.commitConfiguration()
                onMessage(ProtoWords.noCamera, false)
                return
            }
            session.addOutput(output)
            output.setMetadataObjectsDelegate(self, queue: .main)
            if output.availableMetadataObjectTypes.contains(.qr) {
                output.metadataObjectTypes = [.qr]
            }
            session.commitConfiguration()

            let layer = AVCaptureVideoPreviewLayer(session: session)
            layer.videoGravity = .resizeAspectFill
            layer.frame = view.bounds
            view.layer.addSublayer(layer)
            preview = layer
            configured = true
        }
        let session = self.session
        queue.async { if !session.isRunning { session.startRunning() } }
    }

    func metadataOutput(_ output: AVCaptureMetadataOutput,
                        didOutput objects: [AVMetadataObject],
                        from connection: AVCaptureConnection) {
        guard !done else { return }
        for object in objects {
            guard let qr = object as? AVMetadataMachineReadableCodeObject, qr.type == .qr,
                  let text = qr.stringValue else { continue }
            if let code = ProtoCode.parse(text) {
                done = true
                let session = self.session
                queue.async { session.stopRunning() }
                onFound(code)
                return
            }
            onMessage(ProtoWords.notOurCode, false)
        }
    }
}
