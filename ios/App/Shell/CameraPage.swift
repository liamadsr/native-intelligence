import AVFoundation
import PhotosUI
import SwiftUI

/// The camera, for a receipt, a card or a vase: the picture goes to the agent.
struct CameraPage: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var phase
    @StateObject private var camera = Camera()
    @State private var photo: PhotosPickerItem?

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()
            if camera.running { CameraView(session: camera.session).ignoresSafeArea() }
            if let problem = camera.problem {
                VStack(spacing: 16) {
                    Text(problem).ni(.lead).multilineTextAlignment(.center)
                    if camera.refused {
                        Button("Open Settings") { UIApplication.shared.open(URL(string: UIApplication.openSettingsURLString)!) }
                            .font(.ni(16, .semibold)).frame(minHeight: 44)
                    }
                }
                .padding(.horizontal, 40)
            }
        }
        .foregroundStyle(.white)
        .overlay(alignment: .top) {
            ZStack {
                Text("Show \(NeedsYou.shared.agentName ?? "your agent") something").ni(.bar).lineLimit(1).padding(.horizontal, 60).accessibilityAddTraits(.isHeader)
                HStack {
                    round("x", "Close") { dismiss() }
                    Spacer()
                    if camera.hasFlash { round("zap", camera.flash ? "Flash is on" : "Flash is off") { camera.flash.toggle() }.foregroundStyle(camera.flash ? .yellow : .white) }
                }
            }
            .padding(.horizontal, 16)
        }
        .overlay(alignment: .bottom) {
            HStack {
                PhotosPicker(selection: $photo, matching: .images) {
                    NIIcon("image", size: 22).foregroundStyle(.white).frame(width: 48, height: 48).background(.black.opacity(0.45), in: RoundedRectangle(cornerRadius: 12))
                }
                .accessibilityLabel("Choose a photo")
                Spacer()
                Button {
                    Task {
                        guard let image = await camera.take() else { return Toasts.shared.show("That photo didn’t come out. Try again.") }
                        leave(with: image)
                    }
                } label: {
                    Circle().fill(.white).frame(width: 70, height: 70).padding(5).overlay { Circle().stroke(.white, lineWidth: 3) }
                }
                .buttonStyle(.niPress)
                .disabled(!camera.running || camera.taking)
                .opacity(camera.running ? 1 : 0.4)
                .accessibilityLabel("Take the photo")
                Spacer()
                Color.clear.frame(width: 48, height: 48)
            }
            .padding(.horizontal, 34)
            .padding(.bottom, 14)
        }
        .statusBarHidden(false)
        .preferredColorScheme(.dark)
        .task { await camera.start() }
        .onDisappear { camera.stop() }
        .onChange(of: phase) { _, now in if now == .active { Task { await camera.start() } } else if now == .background { camera.stop() } }
        .onChange(of: photo) { _, picked in
            guard let picked else { return }
            Task {
                guard let data = try? await picked.loadTransferable(type: Data.self), let image = UIImage(data: data) else {
                    return Toasts.shared.show("Couldn’t open that photo.")
                }
                leave(with: image)
            }
        }
    }

    private func leave(with image: UIImage) {
        dismiss()
        ChatTray.shared.show(image)
    }

    private func round(_ icon: String, _ label: String, _ action: @escaping () -> Void) -> some View {
        Button(action: action) { NIIcon(icon, size: 21).frame(width: 44, height: 44).background(.black.opacity(0.45), in: Circle()) }
            .buttonStyle(.niPress).accessibilityLabel(label)
    }
}

@MainActor
private final class Camera: NSObject, ObservableObject {
    @Published private(set) var running = false
    @Published private(set) var problem: String?
    @Published private(set) var refused = false
    @Published private(set) var hasFlash = false
    @Published private(set) var taking = false
    @Published var flash = false

    let session = AVCaptureSession()
    private let output = AVCapturePhotoOutput()
    private var done: CheckedContinuation<UIImage?, Never>?
    /// Starting and stopping block, so they stay off the main thread, one after the other.
    private let queue = DispatchQueue(label: "ni.camera")

    func start() async {
        guard !running else { return }
        guard let device = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .back) else { return problem = "There’s no camera here. Choose a photo instead." }
        guard await AVCaptureDevice.requestAccess(for: .video) else {
            refused = true
            return problem = "The camera is off for Native Intelligence. Turn it on in your iPhone’s settings, or choose a photo."
        }
        refused = false
        problem = nil
        if session.inputs.isEmpty {
            guard let input = try? AVCaptureDeviceInput(device: device), session.canAddInput(input), session.canAddOutput(output) else { return problem = "The camera didn’t start." }
            session.beginConfiguration()
            session.sessionPreset = .photo
            session.addInput(input)
            session.addOutput(output)
            session.commitConfiguration()
            hasFlash = device.hasFlash
        }
        let session = session
        await withCheckedContinuation { (ready: CheckedContinuation<Void, Never>) in queue.async { session.startRunning(); ready.resume() } }
        running = true
    }

    func stop() {
        guard running else { return }
        running = false
        let session = session
        queue.async { session.stopRunning() }
        done?.resume(returning: nil)
        done = nil
        taking = false
    }

    func take() async -> UIImage? {
        guard running, done == nil else { return nil }
        taking = true
        let settings = AVCapturePhotoSettings()
        if hasFlash { settings.flashMode = flash ? .on : .off }
        return await withCheckedContinuation { next in
            done = next
            output.capturePhoto(with: settings, delegate: self)
        }
    }
}

extension Camera: AVCapturePhotoCaptureDelegate {
    nonisolated func photoOutput(_ output: AVCapturePhotoOutput, didFinishProcessingPhoto photo: AVCapturePhoto, error: Error?) {
        let data = photo.fileDataRepresentation()
        Task { @MainActor in
            taking = false
            done?.resume(returning: data.flatMap(UIImage.init(data:)))
            done = nil
        }
    }
}

private struct CameraView: UIViewRepresentable {
    let session: AVCaptureSession

    final class Screen: UIView {
        override class var layerClass: AnyClass { AVCaptureVideoPreviewLayer.self }
        var preview: AVCaptureVideoPreviewLayer { layer as! AVCaptureVideoPreviewLayer }
    }

    func makeUIView(context: Context) -> Screen {
        let view = Screen()
        view.preview.session = session
        view.preview.videoGravity = .resizeAspectFill
        return view
    }

    func updateUIView(_ view: Screen, context: Context) {}
}
