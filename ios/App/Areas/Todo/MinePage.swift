import SwiftUI

/// One of the person's own: its day, what it belongs to, the words it was said in, and the agent to give it to.
struct MinePage: View {
    let id: UUID
    @ObservedObject private var todos = MyTodos.shared
    @ObservedObject private var needs = NeedsYou.shared
    @ObservedObject private var projects = ProjectStore.shared
    @State private var facts: Facts?
    @State private var captureLines: [CapturesRules.Line] = []
    @State private var sheet: Sheet?
    @State private var giving = false

    private enum Sheet: String, Identifiable { case day, more, edit, people; var id: Self { self } }

    private struct Facts: Decodable {
        let action: Row
        struct Row: Decodable { let projectId: String?; let projectName: String?; let sourceCaptureId: String?; let sourceCaptureTitle: String?; let assigneeName: String? }
    }

    private var todo: Action? { todos.todo(id) }

    var body: some View {
        NIPage("", ask: ask, refresh: { await todos.refresh(); await load() }) {
            if todo != nil { NIRoundButton(icon: "ellipsis", label: "More") { sheet = .more } }
        } content: {
            if let todo { page(todo) }
            else if let problem = todos.problem { NILoadFailed(message: problem) { Task { await todos.refresh() } } }
            else if todos.loaded { NIEmpty(title: "This one is gone", detail: "It was deleted, or it’s in another space.") }
            else { ProgressView().frame(maxWidth: .infinity).padding(.top, 40) }
        }
        .task {
            if !todos.loaded { await todos.refresh() }
            if !needs.loaded { await needs.refresh() }
            await load()
            #if DEBUG
            if previewOpens("PhDay") { sheet = .day } else if previewOpens("PhTodoMore") { sheet = .more }
            #endif
        }
        .sheet(item: $sheet) { which in
            if let todo {
                switch which {
                case .day: DaySheet(todo: todo)
                case .more: TodoMoreSheet(todo: todo) { next in
                    Task { try? await Task.sleep(for: .milliseconds(350)); sheet = next == .edit ? .edit : .people }
                }
                case .edit: TodoEditor(todo: todo)
                case .people: PeopleSheet(todo: todo)
                }
            }
        }
    }

    private var ask: NIAsk {
        NIAsk(placeholder: "Add a note, or ask", context: "The person is looking at their to-do “\(todo?.title ?? "")” (action \(id.uuidString.lowercased()))")
    }

    @ViewBuilder private func page(_ todo: Action) -> some View {
        let checked = todo.status == .completed
        HStack(alignment: .top, spacing: 13) {
            Button { Task { await tick(todo) } } label: {
                NICheckbox(checked: checked).padding(.vertical, 11).padding(.trailing, 4).contentShape(Rectangle())
            }
            .buttonStyle(.niPress)
            .accessibilityLabel(todo.title)
            .accessibilityValue(checked ? "Done" : "Not done")
            .padding(.trailing, -4)
            Text(todo.title).ni(.title).foregroundStyle(checked ? NI.quiet : NI.foreground)
                .padding(.vertical, 8)
                .accessibilityAddTraits(.isHeader)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .overlay(alignment: .bottom) { NI.line.frame(height: 1) }
        chips(todo).padding(.top, 8)
        if todo.status == .suggested { suggestion(todo) }
        if let notes = todo.description, !notes.isEmpty { Text(notes).ni(.lead).textSelection(.enabled).padding(.top, 14) }
        ForEach(todo.links) { link in
            if let url = URL(string: link.url), ["https", "http", "mailto", "tel"].contains(url.scheme ?? "") {
                Link(destination: url) { NIRow(title: link.displayName, lead: { NIIcon("link", size: 20) }) { NIIcon("external-link", size: 16) } }
            }
        }
        source(todo)
        if let agent = needs.agent, !checked, todo.status != .suggested {
            if let job = needs.working.first(where: { $0.source?.actionId?.lowercased() == id.uuidString.lowercased() }) {
                AgentCard(status: .working, title: "\(needs.name(of: job.aiTeamMemberId)) is on it", detail: job.currentStep ?? "See how far it is") {
                    AppRouter.shared.open(.todo(.work(id: job.id)))
                } trail: { NIChevron() }
                .padding(.top, 18)
            } else {
                AgentCard(status: giving ? .working : .resting, title: "Give it to \(agent.name)", detail: "It asks before buying or sending") {
                    guard !giving else { return }
                    giving = true
                    Task {
                        let given = await todos.give(todo, toAgent: agent)
                        giving = false
                        if given { AppRouter.shared.back() }
                    }
                } trail: { EmptyView() }
                .padding(.top, 18)
            }
        }
    }

    private func chips(_ todo: Action) -> some View {
        Wrapped(spacing: 8) {
            FactChip(icon: "calendar", text: todo.dueAt.map { TodoRules.day($0, allDay: todo.allDay) } ?? "No day") { sheet = .day }
            if let name = facts?.action.assigneeName, todo.assigneeId != WorkspaceService.shared.activeMember?.id { FactChip(icon: "user", text: name) { sheet = .people } }
            if let project = facts?.action.projectName ?? todo.projectId.flatMap({ id in projects.project(id.uuidString)?.name }) {
                FactChip(icon: "folder", text: project)
            }
        }
    }

    private func suggestion(_ todo: Action) -> some View {
        HStack(spacing: 8) {
            Button("Leave it") { Task { if await todos.turnDown(todo) { AppRouter.shared.back() } } }.buttonStyle(.niCard(.second))
            Button("Put it on my list") { Task { await todos.keep(todo) } }.buttonStyle(.niCard(.primary))
        }
        .padding(.top, 14)
    }

    /// Where it came from, in the words it was said in when they are known.
    @ViewBuilder private func source(_ todo: Action) -> some View {
        if let capture = todo.sourceCaptureId {
            let quote = todo.originalTranscript.flatMap { $0.isEmpty ? nil : $0 }
            let who = CapturesRules.line(of: quote, in: captureLines)?.who
            Button { AppRouter.shared.open(.captures(quote == nil ? .capture(id: capture) : .said(id: capture, quote: quote ?? ""))) } label: {
                NIRow(title: quote == nil ? "Where it came from" : "\(CapturesRules.said(by: who, person: SupabaseManager.shared.personName)) \(TodoRules.when(todo.createdAt))",
                      detail: (quote.map { "“\($0)”" } ?? facts?.action.sourceCaptureTitle).map(Text.init),
                      lead: { NIIcon("audio-lines", size: 20).foregroundStyle(NI.Ink.indigo) }) { NIChevron() }
            }
            .buttonStyle(.niPress)
            .overlay(alignment: .top) { NI.line.frame(height: 1) }
            .padding(.top, 18)
        }
    }

    private func tick(_ todo: Action) async {
        if todo.status == .completed { await todos.reopen(todo) } else {
            guard await todos.finish(todo) else { return }
            if AppRouter.shared.path.last == .todo(.action(id: id)) { AppRouter.shared.back() }
        }
    }

    private func load() async {
        facts = try? await AppAPI.call("GET", "/api/account/actions/\(id.uuidString.lowercased())")
        if let capture = todo?.sourceCaptureId, todo?.originalTranscript?.isEmpty == false {
            captureLines = CapturesRules.lines(await CaptureStore.shared.capture(capture)?.transcript)
        }
    }
}

/// Which day.
struct DaySheet: View {
    let todo: Action
    @Environment(\.dismiss) private var dismiss
    @State private var choosing = false
    @State private var other = Date()

    private var days: [(name: String, detail: String?, date: Date)] {
        let calendar = Calendar.current, today = calendar.startOfDay(for: .now)
        let tomorrow = calendar.date(byAdding: .day, value: 1, to: today)!, after = calendar.date(byAdding: .day, value: 2, to: today)!
        let next = TodoRules.nextWeek(from: .now)
        var found: [(String, String?, Date)] = [("Today", TodoRules.weekday(today), today), ("Tomorrow", TodoRules.weekday(tomorrow), tomorrow)]
        if after < next { found.append((TodoRules.weekday(after), nil, after)) }
        if next > tomorrow { found.append(("Next week", nil, next)) }
        return found
    }

    var body: some View {
        NISheet {
            Text("When?").font(.ni(20, .semibold)).tracking(-0.4).padding(.top, 4).padding(.bottom, 8).accessibilityAddTraits(.isHeader)
            ForEach(days, id: \.name) { day in
                choice(day.name, detail: day.detail, on: todo.dueAt.map { Calendar.current.isDate($0, inSameDayAs: day.date) } ?? false) { move(day.date) }
            }
            if choosing {
                DatePicker("Another day", selection: $other, displayedComponents: .date).datePickerStyle(.graphical).tint(NI.foreground)
                Button("Set the day") { move(Calendar.current.startOfDay(for: other)) }.buttonStyle(.niPrimary).padding(.top, 6)
            } else {
                choice("Another day", detail: nil, on: false) { choosing = true; other = todo.dueAt ?? .now }
                if todo.dueAt != nil { choice("No day", detail: nil, on: false) { move(nil) } }
            }
        }
    }

    private func choice(_ name: String, detail: String?, on: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            NIRow(title: name, detail: detail.map(Text.init), trail: { if on { NIIcon("check", size: 20).foregroundStyle(NI.foreground) } })
        }
        .buttonStyle(.niPress)
        .accessibilityAddTraits(on ? .isSelected : [])
    }

    private func move(_ day: Date?) {
        dismiss()
        Task { await MyTodos.shared.move(todo, to: day) }
    }
}

/// The three dots of a to-do.
struct TodoMoreSheet: View {
    enum Next { case edit, people }
    let todo: Action
    let then: (Next) -> Void
    @ObservedObject private var people = SpacePeople.shared
    @Environment(\.dismiss) private var dismiss
    @State private var deleting = false

    var body: some View {
        NISheet {
            NISheetRow(icon: "sunrise", title: "Do it tomorrow") {
                dismiss()
                let tomorrow = Calendar.current.date(byAdding: .day, value: 1, to: Calendar.current.startOfDay(for: .now))
                Task { await MyTodos.shared.move(todo, to: tomorrow) }
            }
            if people.others.count == 1, let one = people.others.first {
                NISheetRow(icon: "users", title: "Give it to \(one.first)") {
                    dismiss()
                    Task { if await MyTodos.shared.give(todo, to: one) { AppRouter.shared.back() } }
                }
            } else if people.others.count > 1 {
                NISheetRow(icon: "users", title: "Give it to someone") { dismiss(); then(.people) }
            }
            NISheetRow(icon: "pencil", title: "Change the words") { dismiss(); then(.edit) }
            NISheetRow(icon: "trash-2", title: "Delete it") { deleting = true }
        }
        .task { await people.load() }
        // There is no way back from this one: the website keeps no copy.
        .confirmationDialog("Delete “\(todo.title)”? You can’t get it back.", isPresented: $deleting, titleVisibility: .visible) {
            Button("Delete it", role: .destructive) {
                dismiss()
                Task { if await MyTodos.shared.delete(todo) { Toasts.shared.show("Deleted"); AppRouter.shared.back() } }
            }
        }
    }
}

struct PeopleSheet: View {
    let todo: Action
    @ObservedObject private var people = SpacePeople.shared
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NISheet {
            Text("Who gets it?").font(.ni(20, .semibold)).tracking(-0.4).padding(.top, 4).padding(.bottom, 8).accessibilityAddTraits(.isHeader)
            ForEach(people.others) { person in
                Button {
                    dismiss()
                    Task { if await MyTodos.shared.give(todo, to: person) { AppRouter.shared.back() } }
                } label: { NIRow(title: person.name) { NIAvatar(name: person.name, size: 36) } }
                .buttonStyle(.niPress)
            }
            if people.others.isEmpty { Text("Nobody else is in this space.").ni(.sub).foregroundStyle(NI.quiet).padding(.vertical, 12) }
        }
        .task { await people.load() }
    }
}

/// The words of a to-do, and the notes under them.
struct TodoEditor: View {
    let todo: Action
    @State private var title: String
    @State private var notes: String
    @State private var saving = false
    @Environment(\.dismiss) private var dismiss

    init(todo: Action) {
        self.todo = todo
        _title = State(initialValue: todo.title)
        _notes = State(initialValue: todo.description ?? "")
    }

    var body: some View {
        VStack(spacing: 0) {
            NITopBar(leading: .close) { NIBarTitle("Change the words") } trailing: {
                NIRoundButton(icon: "check", label: "Keep the changes", fill: NI.primary, ink: NI.onPrimary) {
                    let words = title.trimmingCharacters(in: .whitespacesAndNewlines)
                    guard !words.isEmpty, !saving else { return }
                    saving = true
                    Task {
                        if await MyTodos.shared.rewrite(todo, title: words, notes: notes) { dismiss() }
                        saving = false
                    }
                }
            }
            .padding(.top, 12)
            TextField("What is to be done", text: $title, axis: .vertical).font(.ni(18, .semibold)).padding(.horizontal, 20).padding(.vertical, 10)
            Rectangle().fill(NI.line).frame(height: 1).padding(.horizontal, 20)
            TextEditor(text: $notes).font(.ni(16)).scrollContentBackground(.hidden).padding(.horizontal, 15).padding(.top, 6)
                .accessibilityLabel("Notes")
        }
        .foregroundStyle(NI.foreground)
        .presentationBackground(NI.background)
        .presentationCornerRadius(32)
    }
}
