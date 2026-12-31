import Combine
import Foundation

/// The person's captures, newest first: NotesService's list, with what the pages do to it.
@MainActor
final class CaptureStore: ObservableObject {
    static let shared = CaptureStore()

    @Published private(set) var all: [Note] = []
    @Published private(set) var loaded = false
    /// Put away a moment ago.
    @Published private var gone: Set<UUID> = []
    private var watching: Set<AnyCancellable> = []

    private init() {
        NotesService.shared.$allNotesForSearch
            .receive(on: DispatchQueue.main)
            .sink { [weak self] in self?.take($0) }
            .store(in: &watching)
        HeldCaptures.shared.objectWillChange.receive(on: DispatchQueue.main).sink { [weak self] in self?.objectWillChange.send() }.store(in: &watching)
    }

    private func take(_ rows: [Note]) {
        #if DEBUG
        if PreviewServer.on { return }
        #endif
        all = rows
    }

    /// One being recorded now has its own page.
    var shown: [Note] {
        // One still on this phone stands in for the website's copy, which has less of it.
        let held = HeldCaptures.shared.here
        let known = Set(held.map(\.id))
        return (held.map(\.note) + all.filter { !known.contains($0.id) }).filter { $0.status != .archived && !gone.contains($0.id) && $0.id != iOSRecordingService.shared.activeCaptureId }
            .sorted { Self.day($0) > Self.day($1) }
    }

    static func day(_ capture: Note) -> Date { capture.startedAt ?? capture.recordedAt ?? capture.createdAt }

    func refresh() async {
        #if DEBUG
        if PreviewServer.on {
            let decoder = JSONDecoder()
            decoder.dateDecodingStrategy = .iso8601
            all = (try? decoder.decode([Note].self, from: PreviewServer.data("GET", "/rest/v1/captures"))) ?? []
            loaded = true
            return
        }
        #endif
        await NotesService.shared.fetchAllNotesForSearch()
        loaded = true
    }

    /// One, from the list or from the server.
    func capture(_ id: UUID) async -> Note? {
        #if DEBUG
        if PreviewServer.on {
            if all.isEmpty { await refresh() }
            return all.first { $0.id == id }
        }
        #endif
        if let held = HeldCaptures.shared.held(id) { return held.note }
        if let known = NotesService.shared.getNote(by: id) { return known }
        return try? await NotesService.shared.fetchNote(by: id)
    }

    /// Read again, for notes that were still being written.
    func reread(_ id: UUID) async -> Note? {
        #if DEBUG
        if PreviewServer.on { return await capture(id) }
        #endif
        if let held = HeldCaptures.shared.held(id) { return held.note }
        return try? await NotesService.shared.fetchNote(by: id)
    }

    /// Into the archive, the way the website puts one away. It can be taken back.
    func putAway(_ capture: Note) async -> Bool {
        let path = "/api/account/captures/\(capture.id.uuidString.lowercased())"
        if let held = HeldCaptures.shared.held(capture.id) {
            HeldCaptures.shared.throwAway(capture.id)
            if held.step == .new { Toasts.shared.show("Deleted"); return true }
        }
        do {
            let _: AppAPI.Done = try await AppAPI.call("DELETE", path)
            gone.insert(capture.id)
            Toasts.shared.show("Deleted") { [weak self] in
                do {
                    let _: AppAPI.Done = try await AppAPI.call("PATCH", path, body: ["status": "active"])
                    self?.gone.remove(capture.id)
                    await self?.refresh()
                } catch { Toasts.shared.show(AppAPI.words(error)) }
            }
            return true
        } catch { Toasts.shared.show(AppAPI.words(error)); return false }
    }

    func rename(_ capture: Note, to title: String) async -> Note? {
        if HeldCaptures.shared.held(capture.id) != nil {
            HeldCaptures.shared.rename(capture.id, to: title)
            return HeldCaptures.shared.held(capture.id)?.note
        }
        var change = UpdateNoteDTO()
        change.title = title
        return await update(capture, change)
    }

    func move(_ capture: Note, to project: ProjectRow) async -> Note? {
        var change = UpdateNoteDTO()
        change.projectId = UUID(uuidString: project.id)
        guard let moved = await update(capture, change) else { return nil }
        Toasts.shared.show("It’s in \(project.name)")
        return moved
    }

    private func update(_ capture: Note, _ change: UpdateNoteDTO) async -> Note? {
        do { return try await NotesService.shared.updateNote(id: capture.id, dto: change) }
        catch { Toasts.shared.show(AppAPI.words(error)); return nil }
    }
}

/// How far a capture's notes are.
enum NotesState {
    case written, writing, interrupted, stalled, none
    /// Finished with no signal: on this phone until there is one.
    case held
    /// Unfinished, and in a space the person isn't in now.
    case elsewhere

    /// The summary is written after the recording ends, in a minute or so. Past three it has stopped
    /// somewhere (the app was closed), and the person can have it finished.
    @MainActor init(_ capture: Note) {
        let words = [capture.aiSummary, capture.summary].contains { !($0?.isEmpty ?? true) }
        let live = iOSRecordingService.shared.activeCaptureId == capture.id
        if let page = PreviewState.of(capture) { self = page }
        else if let held = HeldCaptures.shared.held(capture.id) { self = !Signal.shared.online ? .held : held.refusals > 0 && !HeldCaptures.shared.going ? .stalled : .writing }
        else if words { self = .written }
        else if let space = capture.workspaceId, let now = WorkspaceService.shared.workspaceId, space != now, capture.isInterrupted || capture.batchProcessedAt == nil { self = .elsewhere }
        else if capture.isInterrupted, !live { self = .interrupted }
        else if !live, let ended = capture.endedAt, capture.batchProcessedAt == nil, Date().timeIntervalSince(ended) > 180,
                !(capture.transcript?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ?? true) { self = .stalled }
        else if NotesService.shared.isProcessing(capture) { self = .writing }
        else { self = .none }
    }
}

extension NotesState {
    var isWritten: Bool { switch self { case .written, .none: true; default: false } }
    /// While the notes are being written there is nothing to press.
    var canChange: Bool { switch self { case .writing: false; default: true } }
}

/// The states a preview can't be in by itself: another space, no signal, a recording just finished.
private enum PreviewState {
    @MainActor static func of(_ capture: Note) -> NotesState? {
        #if DEBUG
        guard PreviewServer.on, AppRouter.shared.path.last == .captures(.capture(id: capture.id)) else { return nil }
        let pages: [String: NotesState] = ["PhCapWriting": .writing, "PhCapOther": .elsewhere, "PhCapOffline": .held]
        return PreviewServer.value("-previewPage").flatMap { pages[$0] }
        #else
        return nil
        #endif
    }
}
