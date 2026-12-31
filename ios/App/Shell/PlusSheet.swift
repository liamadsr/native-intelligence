import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

/// The plus button: a photo, a file, a recording, or a job for another agent.
struct PlusSheet: View {
    @Environment(\.dismiss) private var dismiss
    @State private var photo: PhotosPickerItem?
    @State private var pickingPhoto = false
    @State private var pickingFile = false

    var body: some View {
        NISheet {
            NISheetRow(icon: "camera", title: "Take a photo", detail: "A receipt, a business card, a broken vase") { leave { AppRouter.shared.cover = .camera } }
            NISheetRow(icon: "image", title: "Choose a photo") { pickingPhoto = true }
            NISheetRow(icon: "paperclip", title: "Attach a file", detail: "From this phone") { pickingFile = true }
            NISheetRow(icon: "audio-lines", title: "Record a meeting", detail: "Your agent writes the notes") { leave { AppRouter.shared.cover = .recording } }
            NISheetRow(icon: "bot", title: "Hand a job to another agent") { leave { AppRouter.shared.open(.agents(.list)) } }
        }
        .photosPicker(isPresented: $pickingPhoto, selection: $photo, matching: .images)
        .fileImporter(isPresented: $pickingFile, allowedContentTypes: [.item]) { result in
            guard case .success(let url) = result else { return }
            let open = url.startAccessingSecurityScopedResource()
            defer { if open { url.stopAccessingSecurityScopedResource() } }
            guard let data = try? Data(contentsOf: url) else { return Toasts.shared.show("Couldn’t open that file.") }
            let mime = UTType(filenameExtension: url.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
            leave { ChatTray.shared.add(data, name: url.lastPathComponent, mime: mime) }
        }
        .onChange(of: photo) { _, picked in
            guard let picked else { return }
            Task {
                guard let data = try? await picked.loadTransferable(type: Data.self), let image = UIImage(data: data) else {
                    return Toasts.shared.show("Couldn’t open that photo.")
                }
                leave { ChatTray.shared.add(image) }
            }
        }
    }

    /// Closes first: one sheet or cover can be up at a time.
    private func leave(_ then: @escaping () -> Void) {
        dismiss()
        Task {
            try? await Task.sleep(for: .milliseconds(350))
            then()
        }
    }
}

/// Photos and files waiting to go with the next words.
@MainActor
final class ChatTray: ObservableObject {
    static let shared = ChatTray()

    struct Item: Identifiable, Equatable {
        let id = UUID()
        let name: String
        var image: UIImage?
        var file: ChatFile?
        var problem: String?
    }

    @Published private(set) var items: [Item] = []
    private init() {}

    var ready: [ChatFile] { items.compactMap(\.file) }
    var uploading: Bool { items.contains { $0.file == nil && $0.problem == nil } }

    func add(_ image: UIImage) {
        // The agent reads it at this size; a full camera picture is several times the limit.
        let longest = max(image.size.width, image.size.height)
        let scale = min(1, 2000 / max(longest, 1))
        let size = CGSize(width: image.size.width * scale, height: image.size.height * scale)
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let small = UIGraphicsImageRenderer(size: size, format: format).image { _ in image.draw(in: CGRect(origin: .zero, size: size)) }
        guard let data = small.jpegData(compressionQuality: 0.85) else { return }
        add(data, name: "Photo.jpg", mime: "image/jpeg", image: small)
    }

    func add(_ data: Data, name: String, mime: String, image: UIImage? = nil) {
        let item = Item(name: name, image: image ?? (mime.hasPrefix("image/") ? UIImage(data: data) : nil))
        items.append(item)
        Task {
            do { let file = try await ChatFile.upload(data, name: name, mime: mime); change(item.id) { $0.file = file } }
            catch { let words = AppAPI.words(error); change(item.id) { $0.problem = words }; Toasts.shared.show(words) }
        }
    }

    func remove(_ id: UUID) { items.removeAll { $0.id == id } }
    func sent(_ files: [ChatFile]) { items.removeAll { item in item.file.map(files.contains) ?? false } }

    private func change(_ id: UUID, _ edit: (inout Item) -> Void) {
        guard let at = items.firstIndex(where: { $0.id == id }) else { return }
        edit(&items[at])
    }
}

/// The camera, for a receipt, a card or a vase. The picture goes to the message box, with the person's words.
struct CameraPage: UIViewControllerRepresentable {
    @Environment(\.dismiss) private var dismiss

    func makeUIViewController(context: Context) -> UIViewController {
        guard UIImagePickerController.isSourceTypeAvailable(.camera) else {
            Task { dismiss(); Toasts.shared.show("There’s no camera here.") }
            return UIViewController()
        }
        let picker = UIImagePickerController()
        picker.sourceType = .camera
        picker.delegate = context.coordinator
        return picker
    }

    func updateUIViewController(_ controller: UIViewController, context: Context) {}
    func makeCoordinator() -> Coordinator { Coordinator { dismiss() } }

    final class Coordinator: NSObject, UIImagePickerControllerDelegate, UINavigationControllerDelegate {
        let close: () -> Void
        init(close: @escaping () -> Void) { self.close = close }

        func imagePickerController(_ picker: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
            if let image = info[.originalImage] as? UIImage { ChatTray.shared.add(image) }
            close()
        }

        func imagePickerControllerDidCancel(_ picker: UIImagePickerController) { close() }
    }
}
