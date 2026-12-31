import Combine
import Foundation

/// A finished recording on this phone, until the website has all of it and its notes are written.
struct HeldCapture: Codable, Identifiable, Equatable {
    enum Step: String, Codable { case new, made, ended }

    struct File: Codable, Equatable, Identifiable {
        let id: UUID
        let name: String
        /// Seconds into the recording.
        let at: Double
        var stored: String { "\(id.uuidString)-\(name)" }
    }

    let id: UUID
    let userID: UUID
    let workspaceID: UUID?
    let startedAt: Date
    let endedAt: Date
    let seconds: Int
    var title: String
    var projectID: UUID?
    /// The person said it goes nowhere: it isn't filed for them.
    var stays: Bool
    var notes: String
    var transcript: String
    var files: [File]
    var step: Step
    /// Times the website said no. No signal doesn't count.
    var refusals = 0

    /// How it shows until the website's own copy is there.
    var note: Note {
        Note(id: id, userId: userID, workspaceId: workspaceID, projectId: projectID, type: .meeting, title: title.isEmpty ? CaptureAPIService.autoTitle(for: startedAt) : title,
             transcript: transcript, userNotes: notes.isEmpty ? nil : notes, durationSeconds: seconds, recordedAt: startedAt, startedAt: startedAt, endedAt: endedAt, createdAt: startedAt)
    }
}

/// Finished recordings on their way to the website, kept on the phone so none is lost to a dead signal or a closed
/// app. Each goes through the same steps the recorder took before: its row, its words, its end, then its notes.
@MainActor
final class HeldCaptures: ObservableObject {
    static let shared = HeldCaptures()
    @Published private(set) var all: [HeldCapture] = []
    @Published private(set) var going = false
    private var again = false
    private var watching: Set<AnyCancellable> = []

    private init() {
        all = Self.read()
        #if DEBUG
        if PreviewServer.on { all = []; return }
        #endif
        Signal.shared.$online.removeDuplicates().filter { $0 }.sink { [weak self] _ in Task { await self?.go() } }.store(in: &watching)
        // Who is signed in, and in which space, is known a moment after the app opens.
        WorkspaceService.shared.$workspaceId.removeDuplicates().compactMap { $0 }.sink { [weak self] _ in Task { await self?.go() } }.store(in: &watching)
    }

    func held(_ id: UUID) -> HeldCapture? { all.first { $0.id == id } }

    /// Those of the person who is signed in, in the space they are in.
    var here: [HeldCapture] {
        all.filter { $0.userID == SupabaseManager.shared.currentUser?.id && ($0.workspaceID == nil || $0.workspaceID == WorkspaceService.shared.workspaceId) }
    }

    /// On the disk before it counts as kept.
    func keep(_ capture: HeldCapture, files: [UUID: Data]) throws {
        let folder = Self.folder(capture.id)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        for file in capture.files {
            if let data = files[file.id] { try data.write(to: folder.appending(path: file.stored), options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication]) }
        }
        try Self.write(capture)
        all.removeAll { $0.id == capture.id }
        all.append(capture)
    }

    func rename(_ id: UUID, to title: String) { change(id) { $0.title = title } }

    func throwAway(_ id: UUID) {
        all.removeAll { $0.id == id }
        try? FileManager.default.removeItem(at: Self.folder(id))
    }

    // MARK: - Going

    /// The person asks for one that was refused.
    func again(_ id: UUID) async {
        change(id) { $0.refusals = 0 }
        await go()
    }

    func go() async {
        guard !going else { again = true; return }
        going = true
        defer { going = false }
        repeat {
            again = false
            for capture in all where capture.userID == SupabaseManager.shared.currentUser?.id && Signal.shared.online {
                do { try await send(capture.id) }
                catch let error where Self.isNoSignal(error) { return }
                catch {
                    change(capture.id) { $0.refusals += 1 }
                    // It stays in Captures, where the person can have its notes written.
                    if let held = held(capture.id), held.refusals >= 5, held.step == .ended { throwAway(capture.id) }
                }
            }
        } while again
    }

    private func send(_ id: UUID) async throws {
        guard let start = held(id) else { return }
        let space = start.workspaceID
        if start.step == .new {
            try await CaptureAPIService.shared.createCapture(id: id, title: start.title.isEmpty ? CaptureAPIService.autoTitle(for: start.startedAt) : start.title,
                                                             startedAt: start.startedAt, projectId: start.projectID, liveMode: false, workspaceId: space)
            change(id) { $0.step = .made }
        }
        guard let now = held(id) else { return }
        if now.step == .made {
            if !now.transcript.isEmpty { try await CaptureAPIService.shared.replaceTranscript(captureId: id, transcript: now.transcript, workspaceId: space) }
            // Before the notes are written: the person's own go into them.
            if !now.notes.isEmpty || !now.title.isEmpty || now.projectID != nil {
                var change = UpdateNoteDTO()
                if !now.notes.isEmpty { change.userNotes = now.notes }
                if !now.title.isEmpty { change.title = now.title }
                change.projectId = now.projectID
                _ = try await NotesService.shared.updateNote(id: id, dto: change, silent: true)
            }
            for file in now.files {
                guard let data = try? Data(contentsOf: Self.folder(id).appending(path: file.stored)) else { continue }
                do { _ = try await AttachmentService.shared.uploadAttachmentData(data: data, fileName: file.name, noteId: id, projectId: now.projectID) }
                catch let error where !Self.isNoSignal(error) && now.refusals >= 2 {
                    // One file the website won't take doesn't keep the notes from being written.
                    Toasts.shared.show("“\(file.name)” couldn’t be added")
                }
                change(id) { $0.files.removeAll { $0.id == file.id } }
            }
            try await CaptureAPIService.shared.endCapture(captureId: id, endedAt: now.endedAt, durationSeconds: now.seconds, workspaceId: space)
            change(id) { $0.step = .ended }
            await NotesService.shared.refreshNoteAndNotify(id: id)
        }
        if space == nil || space == WorkspaceService.shared.workspaceId {
            guard await iOSRecordingService.runPostCaptureProcessing(captureId: id) else { throw Signal.shared.online ? HeldError.noNotes : URLError(.notConnectedToInternet) }
        } else {
            try await CaptureAPIService.shared.runBatchExtraction(captureId: id, workspaceId: space)
            try? await CaptureAPIService.shared.generateTitle(captureId: id, workspaceId: space)
        }
        let filed = held(id)
        throwAway(id)
        if let filed, filed.projectID == nil, !filed.stays { await file(id) }
    }

    private enum HeldError: Error { case noNotes }

    /// Puts it in the one project it names. Where that isn't plain, it stays in Captures.
    private func file(_ id: UUID) async {
        guard let note = NotesService.shared.getNote(by: id), note.projectId == nil else { return }
        await ProjectStore.shared.refresh()
        let open = ProjectStore.shared.open
        guard let name = CapturesRules.project(for: [note.title, note.aiSummary, note.userNotes], among: open.map(\.name)),
              let project = open.first(where: { $0.name == name }), let projectID = UUID(uuidString: project.id) else { return }
        var change = UpdateNoteDTO()
        change.projectId = projectID
        guard (try? await NotesService.shared.updateNote(id: id, dto: change)) != nil else { return }
        Toasts.shared.show("It’s in \(project.name)") {
            do {
                let _: AppAPI.Done = try await AppAPI.call("PATCH", "/api/account/captures/\(id.uuidString.lowercased())", body: ["project_id": NSNull()])
                await CaptureStore.shared.refresh()
            } catch { Toasts.shared.show(AppAPI.words(error)) }
        }
    }

    private static func isNoSignal(_ error: Error) -> Bool { error is URLError || (error as NSError).domain == NSURLErrorDomain || error is CancellationError }

    // MARK: - On the disk

    private func change(_ id: UUID, _ edit: (inout HeldCapture) -> Void) {
        guard let index = all.firstIndex(where: { $0.id == id }) else { return }
        edit(&all[index])
        try? Self.write(all[index])
    }

    private static let root = URL.applicationSupportDirectory.appending(path: "HeldCaptures", directoryHint: .isDirectory)
    private static func folder(_ id: UUID) -> URL { root.appending(path: id.uuidString, directoryHint: .isDirectory) }

    private static func write(_ capture: HeldCapture) throws {
        try JSONEncoder().encode(capture).write(to: folder(capture.id).appending(path: "capture.json"), options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }

    private static func read() -> [HeldCapture] {
        let folders = (try? FileManager.default.contentsOfDirectory(at: root, includingPropertiesForKeys: nil)) ?? []
        return folders.compactMap { try? JSONDecoder().decode(HeldCapture.self, from: Data(contentsOf: $0.appending(path: "capture.json"))) }.sorted { $0.startedAt < $1.startedAt }
    }
}
