import Combine
import Foundation
import Supabase
import UIKit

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
    /// Deleted by the person; kept a moment for Undo.
    var deleted: Bool?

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
    /// Being deleted, or deleted a moment ago: they wait where they are.
    private var aside: Set<UUID> = []
    /// Tries left after a dropped line, before it waits for the app or the signal to come back.
    private var tries = 3
    private var watching: Set<AnyCancellable> = []

    private init() {
        all = Self.read()
        for gone in all where gone.deleted == true { throwAway(gone.id) }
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

    /// Gone from the list, and still here in case of Undo.
    func setAside(_ id: UUID) { aside.insert(id) }

    func putBack(_ id: UUID) {
        aside.remove(id)
        change(id) { $0.deleted = nil }
        Task { await go() }
    }

    /// Thrown away when nobody has pressed Undo.
    /// - Parameter off: whether the website's copy is deleted already. One made while this was asked isn't.
    func bury(_ id: UUID, after seconds: Double, off: Bool) {
        change(id) { $0.deleted = true }
        Task {
            try? await Task.sleep(for: .seconds(seconds))
            guard let gone = held(id), gone.deleted == true else { return }
            if !off, gone.step != .new { try? await NotesService.shared.deleteNote(id: id) }
            throwAway(id)
            aside.remove(id)
        }
    }

    /// A photo that was still going up when the recording was finished.
    func isUp(_ file: UUID, of id: UUID) { change(id) { $0.files.removeAll { $0.id == file } } }

    // MARK: - Going

    /// The person asks for one that was refused.
    func again(_ id: UUID) async {
        change(id) { $0.refusals = 0 }
        await go()
    }

    func go() async {
        guard !going else { again = true; return }
        going = true
        // The person often leaves the app right after they stop recording.
        let background = UIApplication.shared.beginBackgroundTask(withName: "ni.capture.held")
        defer {
            going = false
            if background != .invalid { UIApplication.shared.endBackgroundTask(background) }
        }
        var dropped = false
        repeat {
            again = false
            for capture in all where capture.userID == SupabaseManager.shared.currentUser?.id && !aside.contains(capture.id) && Signal.shared.online {
                do { try await send(capture.id) }
                catch let error where Self.isNoSignal(error) {
                    // One line that dropped doesn't hold up the recordings behind it.
                    dropped = true
                }
                catch {
                    change(capture.id) { $0.refusals += 1 }
                    // It stays in Captures, where the person can have its notes written.
                    if let held = held(capture.id), held.refusals >= 5, held.step == .ended { throwAway(capture.id) }
                }
            }
        } while again
        guard dropped, Signal.shared.online, tries > 0 else { tries = 3; return }
        tries -= 1
        Task { [weak self] in
            try? await Task.sleep(for: .seconds(20))
            await self?.go()
        }
    }

    /// What the website has of it: nothing when the row is gone, and whether its words can still change.
    private func row(_ id: UUID) async throws -> (there: Bool, locked: Bool) {
        struct Row: Decodable { let ended_at: String?; let is_transcript_locked: Bool? }
        let rows: [Row] = try await SupabaseManager.shared.client.from("captures").select("ended_at, is_transcript_locked").eq("id", value: id.uuidString.lowercased()).execute().value
        return (!rows.isEmpty, rows.first?.is_transcript_locked == true)
    }

    private func send(_ id: UUID) async throws {
        guard let start = held(id) else { return }
        let space = start.workspaceID
        var locked = false
        if start.step == .made {
            let has = try await row(id)
            locked = has.locked
            if !has.there { change(id) { $0.step = .new } }
        }
        if held(id)?.step == .new {
            try await CaptureAPIService.shared.createCapture(id: id, title: start.title.isEmpty ? CaptureAPIService.autoTitle(for: start.startedAt) : start.title,
                                                             startedAt: start.startedAt, projectId: start.projectID, liveMode: false, workspaceId: space)
            change(id) { $0.step = .made }
        }
        guard let now = held(id), !aside.contains(id) else { return }
        if now.step == .made {
            if !now.transcript.isEmpty, !locked { try await CaptureAPIService.shared.replaceTranscript(captureId: id, transcript: now.transcript, workspaceId: space) }
            // Before the notes are written: the person's own go into them.
            if !now.notes.isEmpty || !now.title.isEmpty || now.projectID != nil {
                var change = UpdateNoteDTO()
                if !now.notes.isEmpty { change.userNotes = now.notes }
                if !now.title.isEmpty { change.title = now.title }
                change.projectId = now.projectID
                _ = try await NotesService.shared.updateNote(id: id, dto: change, silent: true)
            }
            for file in now.files where held(id)?.files.contains(file) == true {
                guard let data = try? Data(contentsOf: Self.folder(id).appending(path: file.stored)) else { continue }
                do { _ = try await AttachmentService.shared.uploadAttachmentData(data: data, fileName: file.name, noteId: id, projectId: now.projectID, workspaceId: space) }
                catch let error where Self.neverFits(error) || !Self.isNoSignal(error) && now.refusals >= 2 {
                    // One file the website won't take doesn't keep the notes from being written.
                    Toasts.shared.show("“\(file.name)” couldn’t be added")
                }
                change(id) { $0.files.removeAll { $0.id == file.id } }
            }
            try await CaptureAPIService.shared.endCapture(captureId: id, endedAt: now.endedAt, durationSeconds: now.seconds, workspaceId: space)
            change(id) { $0.step = .ended }
            await NotesService.shared.refreshNoteAndNotify(id: id)
        }
        guard !aside.contains(id) else { return }
        // A name alone has nothing to write notes from.
        if now.transcript.isEmpty, now.notes.isEmpty, now.files.isEmpty { return throwAway(id) }
        if space == nil || space == WorkspaceService.shared.workspaceId {
            guard await iOSRecordingService.runPostCaptureProcessing(captureId: id, workspaceId: space) else { throw Signal.shared.online ? HeldError.noNotes : URLError(.notConnectedToInternet) }
        } else {
            try await CaptureAPIService.shared.runBatchExtraction(captureId: id, workspaceId: space)
            try? await CaptureAPIService.shared.generateTitle(captureId: id, workspaceId: space)
        }
        guard !aside.contains(id) else { return }
        let filed = held(id)
        throwAway(id)
        if let filed, filed.projectID == nil, !filed.stays { await file(id, in: space) }
    }

    private enum HeldError: Error { case noNotes }

    /// Puts it in the one project it names. Where that isn't plain, it stays in Captures.
    private func file(_ id: UUID, in space: UUID?) async {
        // The projects at hand are the open space's.
        guard let space, space == WorkspaceService.shared.workspaceId else { return }
        guard let note = NotesService.shared.getNote(by: id), note.projectId == nil else { return }
        await ProjectStore.shared.refresh()
        guard space == WorkspaceService.shared.workspaceId else { return }
        let open = ProjectStore.shared.open
        guard let name = CapturesRules.project(for: [note.title, note.aiSummary, note.userNotes], among: open.map(\.name)),
              let project = open.first(where: { $0.name == name }), let projectID = UUID(uuidString: project.id) else { return }
        var change = UpdateNoteDTO()
        change.projectId = projectID
        guard (try? await NotesService.shared.updateNote(id: id, dto: change)) != nil else { return }
        Toasts.shared.show("It’s in \(project.name)") {
            guard space == WorkspaceService.shared.workspaceId else { return Toasts.shared.show("Go back to that space to take it out.") }
            do {
                let _: AppAPI.Done = try await AppAPI.call("PATCH", "/api/account/captures/\(id.uuidString.lowercased())", body: ["project_id": NSNull()])
                await CaptureStore.shared.refresh()
            } catch { Toasts.shared.show(AppAPI.words(error)) }
        }
    }

    /// A kind or a size the website never takes: asking again changes nothing.
    private static func neverFits(_ error: Error) -> Bool {
        switch error as? AttachmentError {
        case .unsupportedFileType, .fileTooLarge, .totalSizeExceeded: true
        default: false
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
