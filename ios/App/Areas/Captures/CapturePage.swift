import SwiftUI

/// A capture: what it was about, what came of it, what was decided, and its words.
struct CapturePage: View {
    let id: UUID
    @ObservedObject private var needs = NeedsYou.shared
    @ObservedObject private var todos = MyTodos.shared
    @ObservedObject private var held = HeldCaptures.shared
    @ObservedObject private var signal = Signal.shared
    @State private var capture: Note?
    @State private var looked = false
    /// It couldn’t be asked for, which doesn’t mean it is gone.
    @State private var unopened: String?
    @State private var came: [Came] = []
    @State private var decided: [Decided] = []
    /// Cards that wait because of this meeting.
    @State private var waiting: Set<String> = []
    @State private var finishing = false
    @State private var trouble: String?
    @State private var sheet: Sheet?

    private enum Sheet: String, Identifiable { case share, more, rename, project; var id: Self { self } }

    struct Came: Decodable, Identifiable {
        let id: String
        let title: String?
        let confirmation: String?
        let dueAt: String?
        let allDay: Bool?
        let statusCategory: String?
        let assigneeName: String?
        let assigneeId: String?

        var done: Bool { statusCategory == "completed" }
    }
    private struct CameAnswer: Decodable { let actions: [Came] }
    struct Decided: Decodable, Identifiable { let id: String; let content: String?; let confirmation: String? }
    private struct DecidedAnswer: Decodable { let decisions: [Decided] }

    var body: some View {
        NIPage("", ask: ask, refresh: load) {
            if let capture, state.map(\.canChange) ?? true {
                if state?.isWritten ?? true, !capture.summaryWords.isEmpty || !came.isEmpty { NIRoundButton(icon: "share", label: "Share the notes") { sheet = .share } }
                NIRoundButton(icon: "ellipsis", label: "More") { sheet = .more }
            }
        } content: {
            if let capture { page(capture) }
            else if let unopened { NILoadFailed(message: unopened) { Task { await load() } } }
            else if looked { NIEmpty(title: "This capture can’t be opened", detail: "It was deleted, or it’s in another space.") }
            else { ProgressView().frame(maxWidth: .infinity).padding(.top, 40) }
        }
        .task {
            await load()
            #if DEBUG
            if previewOpens("PhShare") { sheet = .share } else if previewOpens("PhCapMore") { sheet = .more }
            #endif
            await waitForNotes()
        }
        // It left the phone, or the signal came back: the notes are on their way.
        .onChange(of: held.held(id)) { _, _ in Task { if let fresh = await CaptureStore.shared.reread(id) { capture = fresh }; await waitForNotes() } }
        .sheet(item: $sheet) { which in
            if let capture {
                switch which {
                case .share: ShareCaptureSheet(capture: capture)
                case .more: CaptureMoreSheet(capture: capture) { next in
                    Task { try? await Task.sleep(for: .milliseconds(350)); sheet = next == .rename ? .rename : .project }
                }
                case .rename: RenameCaptureSheet(capture: capture) { self.capture = $0 }
                case .project: ProjectSheet { project in Task { if let moved = await CaptureStore.shared.move(capture, to: project) { self.capture = moved } } }
                }
            }
        }
    }

    private var state: NotesState? { capture.map { NotesState($0) } }

    private var ask: NIAsk {
        NIAsk(placeholder: state?.isWritten ?? true ? "Ask about this meeting" : "Ask about this", context: "The person is looking at a meeting they recorded: “\(capture?.title ?? "")” (capture \(id.uuidString.lowercased()))")
    }

    // MARK: - The page

    @ViewBuilder private func page(_ capture: Note) -> some View {
        let parts = MeetingSummarySections.parse(from: capture.aiSummary ?? capture.content ?? capture.summary ?? "")
        Text(capture.title).ni(.title).accessibilityAddTraits(.isHeader)
        Text(CapturesRules.about(CaptureStore.day(capture), seconds: state == .interrupted ? nil : capture.durationSeconds, place: capture.location))
            .ni(.sub).foregroundStyle(NI.quiet).padding(.top, 4)
        if case .writing = NotesState(capture) { writing } else { written(capture, parts) }
    }

    @ViewBuilder private func written(_ capture: Note, _ parts: MeetingSummarySections) -> some View {
        unfinished(capture)
        if let words = parts.summary, !words.isEmpty { ReplyWords(text: words, lead: true).padding(.top, 14) }
        if capture.others.count > 1 { Text("With \(capture.others.formatted())").ni(.sub).foregroundStyle(NI.quiet).padding(.top, 10) }
        if let link = capture.meetingUrl.flatMap(URL.init(string:)), link.scheme == "https" {
            Link(destination: link) { NIRow(title: "The meeting’s link", detail: link.host().map(Text.init), lead: { NIIcon("video", size: 20) }) { NIIcon("external-link", size: 16) } }
        }
        outcome(parts)
        decisions(parts)
        list("Still open", parts.openQuestions ?? [], icon: "help", ink: NI.Ink.amber)
        if let mine = capture.userNotes, !mine.isEmpty {
            NIListHead("Your notes")
            OwnNotes(text: mine)
        }
        if state != .elsewhere, !(capture.transcript ?? "").isEmpty {
            Button { AppRouter.shared.open(.captures(.words(id: id))) } label: {
                NIRow(title: "Word for word", lead: { NIIcon("scroll-text", size: 20) }) { Text(CapturesRules.length(capture.durationSeconds) ?? "") }
            }
            .buttonStyle(.niPress)
            .overlay(alignment: .top) { if state != .interrupted, state != .stalled { NI.line.frame(height: 1) } }
            .padding(.top, 12)
        }
    }

    @ViewBuilder private func outcome(_ parts: MeetingSummarySections) -> some View {
        let cards = needs.items.filter { waiting.contains($0.id) }
        if !cards.isEmpty || !came.isEmpty {
            NIListHead("What came of it", count: cards.count + came.count)
            ForEach(cards) { item in
                Button { AppRouter.shared.open(.todo(.needs(id: item.id))) } label: {
                    NIRow(title: item.title, detail: Text(item.status).fontWeight(.medium).foregroundStyle(NI.selectedInk), lead: { NISectionIcon(item.section, size: 20) }) { NIChevron() }
                }
                .buttonStyle(.niPress)
            }
            ForEach(came) { row($0) }
        } else {
            // Before the website sorted them into to-dos, or where it found none.
            list("What came of it", (parts.nextSteps ?? []).map { MeetingSummarySections.todo(in: $0)?.words ?? $0 }, icon: "circle", ink: NI.quiet)
        }
    }

    @ViewBuilder private func row(_ came: Came) -> some View {
        let id = UUID(uuidString: came.id)
        let todo = id.flatMap(todos.todo)
        if came.confirmation == "suggested", let todo, todo.status == .suggested { SuggestedLine(todo: todo) }
        else {
            let done = todo.map { $0.status == .completed } ?? came.done
            TodoLine(title: came.title ?? "", detail: under(came, done: done), checked: done,
                     tick: todo.map { todo in { Task { if done { await todos.reopen(todo) } else { await todos.finish(todo) } } } },
                     open: id.map { id in { AppRouter.shared.open(.todo(.action(id: id))) } })
        }
    }

    /// "You, today", "Lena, Thursday", "Joseph did it".
    private func under(_ came: Came, done: Bool) -> String? {
        let me = WorkspaceService.shared.activeMember?.id.uuidString.lowercased()
        let who = came.assigneeId != nil && came.assigneeId?.lowercased() == me ? "You" : came.assigneeName
        if done { return who.map { "\($0) did it" } ?? "Done" }
        let day = AppAPI.date(came.dueAt).map(MyTodos.inside)
        let line = [who, day].compactMap { $0 }.joined(separator: ", ")
        return line.isEmpty ? nil : line.prefix(1).uppercased() + line.dropFirst()
    }

    @ViewBuilder private func decisions(_ parts: MeetingSummarySections) -> some View {
        let words = decided.isEmpty ? parts.decisions ?? [] : decided.filter { $0.confirmation != "dismissed" }.compactMap(\.content)
        list("Decided", words, icon: "gavel", ink: NI.Ink.indigo)
    }

    @ViewBuilder private func list(_ title: String, _ lines: [String], icon: String, ink: Color) -> some View {
        if !lines.isEmpty {
            NIListHead(title, count: lines.count)
            ForEach(Array(lines.enumerated()), id: \.offset) { _, line in WorkStepLine(text: line, gap: 12) { NIIcon(icon, size: 20).foregroundStyle(ink) } }
        }
    }

    // MARK: - Notes that aren't there

    private var writing: some View {
        VStack(spacing: 0) {
            iOSAgentOrb(status: .working, size: 112)
            Text("Writing the notes").ni(.lead).padding(.top, 38)
            Text("You can leave. They’ll be in Captures.").ni(.sub).foregroundStyle(NI.quiet).padding(.top, 4)
        }
        .multilineTextAlignment(.center)
        .frame(maxWidth: .infinity)
        .padding(.top, 74)
    }

    @ViewBuilder private func unfinished(_ capture: Note) -> some View {
        switch NotesState(capture) {
        case .interrupted:
            let minutes = (capture.durationSeconds ?? 0) / 60
            card("This one stopped early", minutes > 0 ? "The app closed \(minutes) \(minutes == 1 ? "minute" : "minutes") in. What was said until then is still here." : "The app closed before it was finished. What was said until then is still here.") {
                Button("Throw it away") { Task { if await CaptureStore.shared.putAway(capture) { AppRouter.shared.back() } } }.buttonStyle(.niCard(.second)).disabled(finishing)
                Button(finishing ? "Writing" : "Write the notes") { Task { await finish() } }.buttonStyle(.niCard(.primary)).disabled(finishing)
            }
        case .stalled:
            card("There are no notes for this one", "Every word is here. The notes just never got written.") {
                Button(finishing ? "Writing" : "Write the notes") { Task { await finish() } }.buttonStyle(.niCard(.primary)).disabled(finishing)
            }
        case .elsewhere:
            let space = WorkspaceService.shared.workspaces.first { $0.id == capture.workspaceId }?.name ?? spaceInPreview
            card(space.map { "This one is in \($0)" } ?? "This one is in another workspace", "You recorded it there. Switch to that workspace to finish it.") {
                Button(finishing ? "Switching" : "Switch and finish it") { Task { await switchAndFinish(capture, space) } }.buttonStyle(.niCard(.primary)).disabled(finishing)
            }
        case .held:
            card("Saved on this phone", "There’s no signal here. \(needs.agentCalled) writes the notes when you’re back online.") { EmptyView() }
        case .none where (capture.transcript ?? "").isEmpty && (capture.userNotes ?? "").isEmpty && capture.summaryWords.isEmpty:
            Text("Nothing was heard.").ni(.body).foregroundStyle(NI.quiet).padding(.top, 14)
        default: EmptyView()
        }
    }

    private var spaceInPreview: String? { previewOpens("PhCapOther") ? "Alex, personal" : nil }

    private func card<Buttons: View>(_ title: String, _ detail: String, @ViewBuilder buttons: () -> Buttons) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(title).ni(.card)
            Text(trouble ?? detail).ni(.body).foregroundStyle(trouble == nil ? NI.foreground : NI.Ink.red).padding(.top, 4)
            if Buttons.self != EmptyView.self { HStack(spacing: 8) { buttons() }.padding(.top, 14) }
        }
        .foregroundStyle(NI.foreground)
        .frame(maxWidth: .infinity, alignment: .leading)
        .niCard()
        .padding(.top, 18)
    }

    private func switchAndFinish(_ capture: Note, _ name: String?) async {
        guard let space = capture.workspaceId, !finishing else { return }
        finishing = true
        trouble = nil
        do {
            try await WorkspaceService.shared.switchWorkspace(to: space)
            finishing = false
            Toasts.shared.show(name.map { "You’re in \($0)" } ?? "You’re in the other workspace")
            await finish()
        } catch {
            finishing = false
            trouble = AppAPI.words(error)
        }
    }

    private func finish() async {
        guard let capture, !finishing else { return }
        // Still on this phone: it goes the rest of its own way.
        if HeldCaptures.shared.held(id) != nil {
            finishing = true
            await HeldCaptures.shared.again(id)
            finishing = false
            if let fresh = await CaptureStore.shared.reread(id) { self.capture = fresh }
            return await loadOutcome()
        }
        finishing = true
        trouble = nil
        defer { finishing = false }
        switch await CaptureRecoveryService.shared.recover(captureId: id, startedAt: capture.startedAt) {
        case .processed:
            if let fresh = await CaptureStore.shared.reread(id) { self.capture = fresh }
            await loadOutcome()
        case .deletedEmpty:
            Toasts.shared.show("Nothing was heard in it, so it’s gone.")
            await CaptureStore.shared.refresh()
            AppRouter.shared.back()
        case .wrongWorkspace: trouble = "This recording is in another space. Switch to it to finish it."
        case .failed(let message): trouble = message ?? "It couldn’t be finished. Try again in a moment."
        }
    }

    // MARK: - Loading

    private func load() async {
        if capture == nil {
            do { capture = try await CaptureStore.shared.look(id); unopened = nil }
            catch is CancellationError { return }
            catch { unopened = AppAPI.words(error); return }
        }
        looked = true
        if let fresh = await CaptureStore.shared.reread(id) { capture = fresh }
        await loadOutcome()
    }

    private func loadOutcome() async {
        let path = "/api/account/captures/\(id.uuidString.lowercased())"
        if !needs.loaded { await needs.refresh() }
        if !todos.loaded { await todos.refresh() }
        if let answer: CameAnswer = try? await AppAPI.call("GET", path + "/actions") { came = answer.actions.filter { $0.confirmation != "dismissed" && $0.statusCategory != "canceled" } }
        if let answer: DecidedAnswer = try? await AppAPI.call("GET", path + "/decisions") { decided = answer.decisions }
        waiting = (try? await NeedFacts.cards(from: id)) ?? waiting
    }

    /// The notes come in by themselves while the page is open.
    private func waitForNotes() async {
        let until = Date().addingTimeInterval(600)
        while !Task.isCancelled, Date() < until, let now = capture, case .writing = NotesState(now) {
            try? await Task.sleep(for: .seconds(5))
            guard !Task.isCancelled else { return }
            if let fresh = await CaptureStore.shared.reread(id) { capture = fresh }
        }
        if let capture, case .written = NotesState(capture), came.isEmpty { await loadOutcome() }
    }
}
