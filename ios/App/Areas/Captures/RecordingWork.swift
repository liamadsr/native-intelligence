import Combine
import Foundation
import UserNotifications

/// The recording's own steps around the recorder: starting it, what is added to it, finishing it and throwing it away.
/// One for the app, since the page comes and goes while it records.
@MainActor
final class RecordingWork: ObservableObject {
    static let shared = RecordingWork()

    struct Added: Identifiable, Equatable {
        let id: UUID
        let name: String
        let isPhoto: Bool
        let at: Double
        /// Still on the phone: it goes with the recording when it is finished.
        var data: Data?
    }

    enum Goes: Equatable { case agent, project(UUID), nowhere }

    @Published private(set) var saving = false
    @Published private(set) var problem: String?
    /// Something to know that stops nothing.
    @Published private(set) var notice: String?
    @Published private(set) var added: [Added] = []
    @Published private(set) var stays = false
    private var tells = false
    /// Photos and files on their way up right now.
    private var uploading: Set<UUID> = []
    private var hiding: Task<Void, Never>?
    private var watching: Set<AnyCancellable> = []
    private var recorder: iOSRecordingService { .shared }

    private init() {
        // Said while it still records, so nobody waits for notes that can't come yet.
        recorder.$captureCreateFailed.removeDuplicates().filter { $0 }.receive(on: DispatchQueue.main)
            .sink { [weak self] _ in self?.say("No signal. It’s kept on this phone, and the notes come later.", for: 5) }.store(in: &watching)
        SpeechModelManager.shared.$state.receive(on: DispatchQueue.main).sink { [weak self] _ in self?.tellWhenReady() }.store(in: &watching)
    }

    /// Stopped with words in it that were never saved. It is finished or thrown away before another starts.
    var leftover: Bool { recorder.state == .idle && !recorder.segments.isEmpty && !saving }

    var goes: Goes {
        get { recorder.liveSelectedProjectId.map(Goes.project) ?? (stays ? .nowhere : .agent) }
        set {
            stays = newValue == .nowhere
            if case .project(let id) = newValue { recorder.liveSelectedProjectId = id } else { recorder.liveSelectedProjectId = nil }
        }
    }

    // MARK: - Starting

    /// Starts, when the phone can turn speech into words. The page says why when it can't.
    func start() {
        guard recorder.state == .idle, !saving, recorder.segments.isEmpty else { return }
        problem = nil
        guard SpeechModelManager.shared.isReady else {
            Task { await SpeechModelManager.shared.prewarm() }
            return
        }
        clear()
        recorder.errorMessage = nil
        do { try recorder.startRecording() } catch { recorder.errorMessage = error.localizedDescription }
    }

    private func clear() {
        added = []
        stays = false
        problem = nil
        notice = nil
    }

    // MARK: - Finishing

    private enum End { case kept(UUID), nothing(String?), failed }

    /// Finishes, and when it is safe closes the page and opens the capture, where its notes come in.
    func finishAndOpen() async {
        let end = await finish()
        let up = AppRouter.shared.cover == .recording
        if case .failed = end {
            if !up, let problem { Toasts.shared.show(problem) }
            return
        }
        if up { AppRouter.shared.cover = nil }
        switch end {
        case .kept(let id): AppRouter.shared.open(.captures(.capture(id: id)))
        case .nothing(let why): Toasts.shared.show(why.map { "Nothing was kept. \($0)" } ?? "Nobody said anything, so nothing was kept.", seconds: why == nil ? nil : 7)
        case .failed: break
        }
    }

    /// For a recording left from before: it is kept, and the new one starts.
    func finishLeftover() async {
        guard case .failed = await finish() else {
            Toasts.shared.show("It’s in Captures")
            return start()
        }
    }

    private func finish() async -> End {
        guard !saving, recorder.hasActiveSession || !recorder.segments.isEmpty else { return .failed }
        saving = true
        defer { saving = false }
        problem = nil
        if recorder.hasActiveSession {
            recorder.stopRecording()
            // The last words come only when the phone has worked through what it heard.
            await recorder.awaitFinalization()
        }
        let words = recorder.segments.sorted { $0.segmentIndex < $1.segmentIndex }.filter { !$0.text.isEmpty }
        let notes = recorder.liveUserNotes.trimmingCharacters(in: .whitespacesAndNewlines)
        let title = recorder.liveNoteTitle.trimmingCharacters(in: .whitespacesAndNewlines)
        if words.isEmpty, notes.isEmpty, title.isEmpty, added.isEmpty {
            // Said before the recorder forgets it: hearing nothing and failing to hear are not the same.
            let why = recorder.errorMessage
            await recorder.cancelRecording()?.value
            clear()
            return .nothing(why)
        }
        // One going up now would go up a second time with the rest.
        for _ in 0..<50 where !uploading.isEmpty { try? await Task.sleep(for: .milliseconds(200)) }
        guard let person = recorder.startedBy ?? SupabaseManager.shared.currentUser?.id else { problem = "Sign in to save it. It’s still here."; return .failed }
        let made = recorder.activeCaptureId
        let end = Date()
        let capture = HeldCapture(id: made ?? recorder.askedId ?? UUID(), userID: person, workspaceID: recorder.startedIn ?? WorkspaceService.shared.workspaceId,
                                  startedAt: recorder.recordingStartedAt ?? end.addingTimeInterval(-recorder.elapsedSeconds), endedAt: end, seconds: Int(recorder.elapsedSeconds),
                                  title: title, projectID: recorder.liveSelectedProjectId, stays: stays, notes: notes,
                                  // The website's own form, a line for each thing said.
                                  transcript: words.map { "[\($0.source.displayLabel)] \($0.text)" }.joined(separator: "\n"),
                                  files: added.filter { $0.data != nil }.map { .init(id: $0.id, name: $0.name, at: $0.at) }, step: made == nil ? .new : .made)
        do { try HeldCaptures.shared.keep(capture, files: Dictionary(uniqueKeysWithValues: added.compactMap { item in item.data.map { (item.id, $0) } })) }
        catch {
            problem = "It couldn’t be saved: this phone may be full. It’s still here, so try again."
            return .failed
        }
        // The phone's copy is whole, and it is the one that gets finished from here on.
        recorder.cancelRecording(deleteServerCapture: false)
        if let made { InFlightCaptureStore.shared.clear(captureId: made) }
        clear()
        Task { await HeldCaptures.shared.go() }
        return .kept(capture.id)
    }

    /// Waits for the website to delete it, so Captures doesn't show it again a moment later.
    func throwAway() async {
        guard !saving else { return }
        saving = true
        await recorder.cancelRecording()?.value
        clear()
        saving = false
    }

    // MARK: - Photos and files

    func add(photo data: Data) async {
        let at = recorder.elapsedSeconds
        // The minute is in its name, so the notes can say what was on the table then.
        await add(data, named: "Photo at \(Int(at) / 60)m\(String(format: "%02d", Int(at) % 60))s.jpg", isPhoto: true)
    }

    func add(file url: URL) async -> Bool {
        let open = url.startAccessingSecurityScopedResource()
        defer { if open { url.stopAccessingSecurityScopedResource() } }
        guard AttachmentConfig.isAllowedExtension(url.pathExtension.lowercased()) else { say("That kind of file can’t be added. Pictures, PDFs and documents can.", for: 5); return false }
        if let size = try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize, Int64(size) > AttachmentConfig.maxFileSizeBytes { say("That file is too big to add.", for: 4); return false }
        guard let data = try? Data(contentsOf: url) else { say("That file couldn’t be opened.", for: 4); return false }
        await add(data, named: url.lastPathComponent, isPhoto: false)
        return true
    }

    private func add(_ data: Data, named name: String, isPhoto: Bool) async {
        let item = Added(id: UUID(), name: name, isPhoto: isPhoto, at: recorder.elapsedSeconds, data: data)
        added.append(item)
        guard let id = recorder.activeCaptureId else { return }
        // Up right away where it can be. Else it stays here and goes with the rest.
        uploading.insert(item.id)
        defer { uploading.remove(item.id) }
        guard (try? await AttachmentService.shared.uploadAttachmentData(data: data, fileName: name, noteId: id, projectId: recorder.liveSelectedProjectId, workspaceId: recorder.startedIn)) != nil else { return }
        if let index = added.firstIndex(where: { $0.id == item.id }) { added[index].data = nil } else { HeldCaptures.shared.isUp(item.id, of: id) }
    }

    // MARK: - The first time

    func tellMe() async {
        tells = true
        let allowed = (try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound])) ?? false
        Toasts.shared.show(allowed ? "You’ll hear when you can record" : "Look here again in a few minutes")
        tellWhenReady()
    }

    private func tellWhenReady() {
        guard tells, SpeechModelManager.shared.isReady else { return }
        tells = false
        let content = UNMutableNotificationContent()
        content.title = "Your iPhone is ready"
        content.body = "You can record now."
        UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: "recording-ready", content: content, trigger: nil))
    }

    #if DEBUG
    func preview(added: [Added]) { self.added = added }
    #endif

    private func say(_ words: String, for seconds: Double) {
        notice = words
        hiding?.cancel()
        hiding = Task { [weak self] in
            try? await Task.sleep(for: .seconds(seconds))
            if !Task.isCancelled { self?.notice = nil }
        }
    }
}
