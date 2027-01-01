import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

/// The plus button: a photo, a file, a recording, or a job for another agent.
struct PlusSheet: View {
    @Environment(\.dismiss) private var dismiss
    @State private var photo: PhotosPickerItem?
    @State private var pickingPhoto = false
    @State private var pickingFile = false
    @State private var pickingMeeting = false

    init() {
        #if DEBUG
        _pickingMeeting = State(initialValue: PreviewServer.value("-previewPage") == "PhAddMeeting")
        #endif
    }

    var body: some View {
        NISheet {
            if pickingMeeting { MeetingPick(leave: leave) } else { rows }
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
                leave { ChatTray.shared.show(image) }
            }
        }
    }

    @ViewBuilder private var rows: some View {
            NISheetRow(icon: "camera", title: "Take a photo", detail: "A receipt, a business card, a broken vase") { leave { AppRouter.shared.cover = .camera } }
            NISheetRow(icon: "image", title: "Choose a photo") { pickingPhoto = true }
            NISheetRow(icon: "paperclip", title: "Attach a file", detail: "From this phone, or iCloud Drive") { pickingFile = true }
            NISheetRow(icon: "scroll-text", title: "Add a meeting’s notes") { pickingMeeting = true }
            NISheetRow(icon: "audio-lines", title: "Record a meeting", detail: "Your agent writes the notes") { leave { AppRouter.shared.cover = .recording } }
            NISheetRow(icon: "bot", title: "Hand a job to another agent", line: false) { leave { AppRouter.shared.open(.agents(.list)) } }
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

/// The latest recordings: the one picked goes on the message box, and the agent reads its notes.
private struct MeetingPick: View {
    let leave: (@escaping () -> Void) -> Void
    @ObservedObject private var notes = NotesService.shared

    private var latest: [Note] { Array(notes.notes.sorted { ($0.recordedAt ?? $0.createdAt) > ($1.recordedAt ?? $1.createdAt) }.prefix(6)) }

    var body: some View {
        if latest.isEmpty {
            Text("You haven’t recorded anything yet").ni(.card).foregroundStyle(NI.foreground).padding(.vertical, 8)
            Button("Record") { leave { AppRouter.shared.cover = .recording } }.buttonStyle(.niPrimary).padding(.top, 8)
        } else {
            Text("Which one?").font(.ni(20, .semibold)).foregroundStyle(NI.foreground).padding(.vertical, 6).accessibilityAddTraits(.isHeader)
            ForEach(Array(latest.enumerated()), id: \.element.id) { index, note in
                Button { leave { ChatTray.shared.add(meeting: note.id, title: note.title) } } label: {
                    NIRow(title: note.title, detail: Text(when(note)), line: index < latest.count - 1) { NIAvatar(name: note.title, size: 36) }
                }
                .buttonStyle(.niPress)
            }
        }
    }

    private func when(_ note: Note) -> String {
        let at = note.recordedAt ?? note.createdAt
        let day = Calendar.current.isDateInToday(at) ? "Today" : Calendar.current.isDateInYesterday(at) ? "Yesterday" : at.formatted(.dateTime.month().day())
        guard let seconds = note.durationSeconds, seconds > 0 else { return day }
        return seconds < 60 ? "\(day), \(seconds) seconds" : "\(day), \(Int((Double(seconds) / 60).rounded())) min"
    }
}

/// Photos and files waiting to go with the next words.
@MainActor
final class ChatTray: ObservableObject {
    static let shared = ChatTray()

    struct Item: Identifiable, Equatable {
        let id = UUID()
        let name: String
        /// A meeting whose notes the agent reads.
        var meeting: UUID?
        var image: UIImage?
        var file: ChatFile?
        var problem: String?
    }

    @Published private(set) var items: [Item] = []
    private init() {}

    var ready: [ChatFile] { items.compactMap(\.file) }
    var uploading: Bool { items.contains { $0.file == nil && $0.meeting == nil && $0.problem == nil } }

    /// A photo just taken or chosen. On Home it goes to the agent at once, as in a chat with a person; during
    /// a call, and on other pages, it waits for the words that go with it.
    func show(_ image: UIImage) {
        add(image)
        guard AppRouter.shared.homeShowing, !AgentCall.shared.isOn, Signal.shared.online, items.count == 1, let id = items.last?.id else { return }
        Task {
            while items.first(where: { $0.id == id }).map({ $0.file == nil && $0.problem == nil }) == true { try? await Task.sleep(for: .milliseconds(100)) }
            guard let file = items.first(where: { $0.id == id })?.file, items.count == 1, !AgentCall.shared.isOn,
                  await AskAnywhere.shared.send(ChatFile.wordless(1), context: nil, files: [file]) else { return }
            sent([file])
        }
    }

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

    func forget() { items = [] }

    /// A message was taken back: what went with it waits again.
    func putBack(_ files: [ChatFile]) {
        for file in files where !items.contains(where: { $0.file == file }) {
            let item = Item(name: file.name, file: file)
            items.append(item)
            guard file.mime.hasPrefix("image/"), let url = URL(string: file.url) else { continue }
            Task { if let (data, _) = try? await URLSession.shared.data(from: url), let image = UIImage(data: data) { change(item.id) { $0.image = image } } }
        }
    }

    func add(meeting id: UUID, title: String) {
        guard !items.contains(where: { $0.meeting == id }) else { return }
        items.append(Item(name: title, meeting: id))
    }

    /// What the agent is told with the next words: the page's own line, and the meetings put on the box.
    func context(_ about: String?) -> String? {
        let meetings = items.compactMap(\.meeting)
        let line = meetings.isEmpty ? nil : "Attached capture IDs: " + meetings.map { $0.uuidString.lowercased() }.joined(separator: ", ")
        let lines = [about, line].compactMap(\.self)
        return lines.isEmpty ? nil : lines.joined(separator: "\n")
    }

    func remove(_ id: UUID) { items.removeAll { $0.id == id } }
    func sent(_ files: [ChatFile]) { items.removeAll { item in item.meeting != nil || (item.file.map(files.contains) ?? false) } }

    private func change(_ id: UUID, _ edit: (inout Item) -> Void) {
        guard let at = items.firstIndex(where: { $0.id == id }) else { return }
        edit(&items[at])
    }
}
