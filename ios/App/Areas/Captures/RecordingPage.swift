import SwiftUI

/// The recorder, over the whole app. Putting it away with the arrow keeps it recording; Finish has the notes written.
struct RecordingPage: View {
    @ObservedObject private var recorder = iOSRecordingService.shared
    @ObservedObject private var model = SpeechModelManager.shared
    @ObservedObject private var needs = NeedsYou.shared
    @ObservedObject private var projects = ProjectStore.shared
    @ObservedObject private var work = RecordingWork.shared
    @StateObject private var typing = NotesTyping()
    @Environment(\.dismiss) private var dismiss
    @State private var face = Face.recording
    @State private var sheet: Sheet?
    @State private var way: AddsToRecording.Way?
    @State private var throwing = false
    @FocusState private var naming: Bool

    private enum Face { case recording, notes, words }
    private enum Sheet: String, Identifiable { case more, attach, place, left; var id: Self { self } }

    /// Nothing recorded, and the phone can't turn speech into words yet.
    private var waiting: Bool {
        #if DEBUG
        if PreviewServer.on { return previewOpens("PhRecWait") }
        #endif
        return !recorder.hasActiveSession && recorder.segments.isEmpty && !work.saving && !model.isReady
    }

    var body: some View {
        let now = now
        NIPageFrame(leading: .none) { if !waiting { RecordingClock(now: now) } } trailing: {
            if !waiting {
                NIRoundButton(icon: "camera", label: "Add a photo") { sheet = .attach }
                NIRoundButton(icon: "ellipsis", label: "More") { sheet = .more }
            }
        } content: {
            if waiting { GettingReady(model: model, work: work) { dismiss() } }
            else {
                middle(now)
                    .safeAreaInset(edge: .bottom, spacing: 0) {
                        if face == .notes { NotesBar(typing: typing) { typing.end(); show(.recording) } } else { controls(now) }
                    }
            }
        }
        .overlay(alignment: .topLeading) { way(back: now).padding(.leading, 16).padding(.top, 4) }
        .onAppear(perform: appear)
        // The Action Button again, with the page already up: the person tries once more.
        .onReceive(NotificationCenter.default.publisher(for: .openRecordingSheet)) { _ in start() }
        .onChange(of: model.isReady) { _, ready in
            guard ready, recorder.state == .idle, recorder.segments.isEmpty else { return }
            recorder.errorMessage = nil
            start()
        }
        .modifier(AddsToRecording(way: $way, work: work))
        .sheet(item: $sheet) { which in
            switch which {
            case .more: RecordingMoreSheet(then: next)
            case .attach: RecordingAttachSheet { way in later { self.way = way } }
            case .place: RecordingPlaceSheet(work: work)
            case .left: RecordingLeftSheet(work: work)
            }
        }
        .alert("Throw this away?", isPresented: $throwing) {
            Button("Keep recording", role: .cancel) {}
            Button("Throw away", role: .destructive) { Task { await work.throwAway(); Toasts.shared.show("The recording is gone"); AppRouter.shared.go(to: .home); dismiss() } }
        } message: { Text("The sound, the words and your notes are deleted. You can’t get them back.") }
    }

    /// Down keeps recording and goes back to the app; from the notes or the words it goes back to the recording.
    private func way(back now: RecordingNow) -> some View {
        NIRoundButton(icon: waiting ? "chevron-left" : "chevron-down", label: face != .recording ? "Back to the recording" : now.on ? "Keep recording and look around" : "Close") {
            if face == .recording { dismiss() } else { typing.end(); show(.recording) }
        }
    }

    private func show(_ face: Face) { withAnimation(.easeOut(duration: 0.18)) { self.face = face } }

    private func start() {
        #if DEBUG
        if PreviewServer.on { return }
        #endif
        if work.leftover { sheet = .left } else { work.start() }
    }

    private func appear() {
        start()
        Task { await projects.refresh() }
        #if DEBUG
        if previewOpens("PhRecNotes") { face = .notes } else if previewOpens("PhRecWords") { face = .words }
        else if previewOpens("PhRecMore") { sheet = .more } else if previewOpens("PhRecAttach") { sheet = .attach }
        else if previewOpens("PhRecWhere") { sheet = .place } else if previewOpens("PhRecLeft") { sheet = .left }
        else if previewOpens("PhRecDiscard") { throwing = true }
        #endif
    }

    private func next(_ next: RecordingMoreSheet.Next) {
        switch next {
        case .words: show(.words)
        case .attach: later { sheet = .attach }
        case .place: later { sheet = .place }
        case .throwAway: later { throwing = true }
        }
    }

    /// After the sheet that asked for it is down: two can't be up at once.
    private func later(_ act: @escaping () -> Void) { Task { try? await Task.sleep(for: .milliseconds(350)); act() } }

    // MARK: - The middle

    @ViewBuilder private func middle(_ now: RecordingNow) -> some View {
        if face == .words { RecordedWords(now: now) }
        else {
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    if face == .recording, now.lines.isEmpty, now.hearing == nil, now.on, !now.paused, recorder.liveNoteTitle.isEmpty, recorder.liveUserNotes.isEmpty, work.added.isEmpty { quiet }
                    else {
                        name
                        if face == .notes { NotesEditor(text: $recorder.liveUserNotes, typing: typing).frame(minHeight: 260).padding(.top, 18) } else { recording(now) }
                    }
                }
                .foregroundStyle(NI.foreground)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 20).padding(.top, 14).padding(.bottom, 20)
            }
            .scrollIndicators(.hidden)
            .scrollDismissesKeyboard(.interactively)
        }
    }

    /// The first seconds, before anybody has said anything.
    private var quiet: some View {
        VStack(spacing: 0) {
            Text("Listening").ni(.title).accessibilityAddTraits(.isHeader)
            Text("The words come in here as people talk.").ni(.sub).foregroundStyle(NI.quiet).padding(.top, 4)
            problems
            Button("Write your own note") { show(.notes) }.buttonStyle(.niPlain).padding(.top, 10)
        }
        .multilineTextAlignment(.center)
        .frame(maxWidth: .infinity)
        .padding(.top, 156)
    }

    @ViewBuilder private var problems: some View {
        if let problem = work.problem ?? recorder.errorMessage { RecordingNotice(icon: "circle-alert", words: problem, ink: NI.Ink.red) }
        if let notice = work.notice { RecordingNotice(icon: "cloud-off", words: notice, ink: NI.Ink.amber) }
    }

    @ViewBuilder private var name: some View {
        TextField("What is this about?", text: $recorder.liveNoteTitle, axis: .vertical)
            .ni(.title)
            .focused($naming)
            .submitLabel(.done)
            .onChange(of: recorder.liveNoteTitle) { _, title in
                // Return ends the name: it is one line.
                if title.contains("\n") { recorder.liveNoteTitle = title.replacingOccurrences(of: "\n", with: ""); naming = false }
            }
        Button { sheet = .place } label: {
            HStack(spacing: 6) {
                NIIcon("folder", size: 14)
                Text(place).font(.ni(13)).lineLimit(1)
                NIIcon("chevron-down", size: 13)
            }
            .padding(.horizontal, 11).frame(minHeight: 32)
            .background(NI.tintHover, in: Capsule())
            .padding(.vertical, 6).contentShape(Rectangle())
        }
        .buttonStyle(.niPress)
        .padding(.top, 2)
        .accessibilityHint("Choose where it goes")
        problems
    }

    private var place: String {
        switch work.goes {
        case .agent: "\(needs.agentCalled) files it"
        case .project(let id): projects.project(id.uuidString)?.name ?? "A project"
        case .nowhere: "Nowhere yet"
        }
    }

    @ViewBuilder private func recording(_ now: RecordingNow) -> some View {
        if recorder.liveUserNotes.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            Button { show(.notes) } label: {
                HStack(spacing: 10) { NIIcon("pencil", size: 18); Text("Write your own note").font(.ni(16)); Spacer(minLength: 0) }
                    .foregroundStyle(NI.quiet)
                    .padding(.horizontal, 16).frame(minHeight: 48)
                    .background(NI.tintHover, in: Capsule())
            }
            .buttonStyle(.niPress)
            .padding(.top, 8)
        } else {
            NIListHead("Your notes", actionLabel: "Change") { show(.notes) }
            OwnNotes(text: recorder.liveUserNotes)
        }
        ForEach(work.added) { AddedTile(item: $0) }
        let last = now.hearing ?? now.lines.last?.text
        NIListHead("Being said now", actionLabel: last == nil ? nil : "All of it") { show(.words) }
        Text(last.map { "“\($0)”" } ?? (now.on ? "Nothing yet." : "It isn’t recording.")).ni(.lead).foregroundStyle(NI.quiet)
    }

    // MARK: - The bottom

    private func controls(_ now: RecordingNow) -> some View {
        VStack(spacing: 16) {
            LevelBars(level: now.level, still: now.paused || !now.on)
            HStack(spacing: 10) {
                if now.on {
                    Button { now.paused ? recorder.resumeRecording() : recorder.pauseRecording() } label: {
                        HStack(spacing: 8) { NIIcon(now.paused ? "play" : "pause-bars", size: 18); Text(now.paused ? "Go on" : "Pause") }
                    }
                    .buttonStyle(NIButtonStyle(kind: .second))
                    .disabled(work.saving || recorder.state == .stopping)
                }
                if now.on || work.leftover || work.saving {
                    Button(work.saving ? "Saving" : "Finish") { Task { await work.finishAndOpen() } }.buttonStyle(.niPrimary).disabled(work.saving)
                } else {
                    Button("Start") { start() }.buttonStyle(.niPrimary)
                }
            }
        }
        .padding(.horizontal, 20).padding(.top, 12).padding(.bottom, bottomRoom)
        .background(NI.background)
    }

    private var now: RecordingNow {
        #if DEBUG
        if PreviewServer.on { return previewRecording() }
        #endif
        return RecordingNow(recorder)
    }
}

/// Every word as it is said. It stays at the end unless the person looks further up.
private struct RecordedWords: View {
    let now: RecordingNow

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 0) {
                if now.lines.isEmpty, now.hearing == nil { Text("Nothing yet.").ni(.lead).foregroundStyle(NI.quiet).padding(14) }
                ForEach(now.lines) { line in
                    VStack(alignment: .leading, spacing: 2) {
                        HStack(spacing: 8) {
                            if let who = line.who { Text(who).font(.ni(14, .semibold)) }
                            Text(line.at).ni(.small).foregroundStyle(NI.quiet).monospacedDigit()
                        }
                        Text(line.text).ni(.lead).textSelection(.enabled)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 14).padding(.vertical, 11)
                    .background(line.id == now.lines.last?.id ? NI.ownWords : .clear, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
                }
                if let hearing = now.hearing { Text(hearing).ni(.lead).foregroundStyle(NI.quiet).padding(.horizontal, 14).padding(.vertical, 11) }
            }
            .foregroundStyle(NI.foreground)
            .padding(.horizontal, 6).padding(.top, 6).padding(.bottom, 20)
        }
        .scrollIndicators(.hidden)
        .defaultScrollAnchor(.top, for: .alignment)
        .defaultScrollAnchor(.bottom, for: .initialOffset)
        .defaultScrollAnchor(.bottom, for: .sizeChanges)
    }
}

/// The first time: the phone gets what it needs to write speech down, or says why it can't.
private struct GettingReady: View {
    @ObservedObject var model: SpeechModelManager
    let work: RecordingWork
    let close: () -> Void

    var body: some View {
        VStack(spacing: 0) {
            NIIcon(broken ? "circle-alert" : "download", size: 28).foregroundStyle(NI.quiet)
            Text(title).ni(.title).padding(.top, 16).accessibilityAddTraits(.isHeader)
            Text(detail).ni(.sub).foregroundStyle(NI.quiet).padding(.top, 4).frame(maxWidth: 300)
            if let part {
                ProgressView(value: part).tint(NI.foreground).frame(width: 220).padding(.top, 22)
                Text("\(Int(part * 100))% done").ni(.small).foregroundStyle(NI.quiet).padding(.top, 10)
            } else if !broken { ProgressView().padding(.top, 22) }
        }
        .foregroundStyle(NI.foreground)
        .multilineTextAlignment(.center)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .padding(.top, 150).padding(.horizontal, 20)
        .safeAreaInset(edge: .bottom) {
            Group {
                if case .failed = model.state { Button("Try again") { Task { await model.prewarm() } }.buttonStyle(.niPrimary) }
                else if !broken { Button("Tell me when it’s ready") { AppRouter.shared.go(to: .home); close(); Task { await work.tellMe() } }.buttonStyle(NIButtonStyle(kind: .second, wide: true)) }
            }
            .padding(.horizontal, 20).padding(.bottom, bottomRoom)
        }
    }

    private var broken: Bool {
        switch model.state {
        case .unsupportedDevice, .unsupportedLanguage, .failed: !PreviewCheck.on
        default: false
        }
    }

    private var part: Double? {
        if PreviewCheck.on { return 0.42 }
        if case .downloading(let progress) = model.state { return progress.fractionCompleted }
        return nil
    }

    private var title: String {
        if PreviewCheck.on { return "Getting your iPhone ready" }
        return switch model.state {
        case .unsupportedDevice: "This iPhone can’t record here"
        case .unsupportedLanguage: "Your language isn’t there yet"
        case .failed: "It didn’t get ready"
        default: "Getting your iPhone ready"
        }
    }

    private var detail: String {
        if !PreviewCheck.on {
            switch model.state {
            case .unsupportedDevice: return "It has no way to write down speech by itself. A newer iPhone does."
            case .unsupportedLanguage: return "This iPhone can’t write down speech in the language it is set to."
            case .failed(let message): return message
            default: break
            }
        }
        return "It downloads what it needs to write down speech. This happens once, and then it works without a signal too."
    }
}

/// The simulator has no speech model, so a preview shows the download as if it had.
private enum PreviewCheck {
    @MainActor static var on: Bool {
        #if DEBUG
        PreviewServer.on
        #else
        false
        #endif
    }
}

/// The buttons sit low, as the message box does, but not on the edge of a phone that has a home button.
@MainActor var bottomRoom: CGFloat {
    let scene = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first
    return (scene?.keyWindow?.safeAreaInsets.bottom ?? 0) > 0 ? -8 : 12
}
