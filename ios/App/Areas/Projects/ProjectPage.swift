import SwiftUI

/// One project: what is to do in it, its notes and its files.
struct ProjectPage: View {
    let id: String
    @ObservedObject private var store = ProjectStore.shared
    @ObservedObject private var needs = NeedsYou.shared
    @ObservedObject private var todos = MyTodos.shared
    @State private var alone: ProjectRow?
    @State private var inside: ProjectStore.Inside?
    @State private var problem: String?
    @State private var sheet: Sheet?

    private enum Sheet: String, Identifiable { case more, rename, people; var id: Self { self } }

    private var project: ProjectRow? { store.project(id) ?? alone }

    var body: some View {
        NIPage("", ask: ask, refresh: load) {
            if project != nil {
                if inside?.isEmpty == false { NIRoundButton(icon: "share", label: "Share it") { sheet = .people } }
                NIRoundButton(icon: "ellipsis", label: "More") { sheet = .more }
            }
        } content: {
            if let project, let inside {
                if inside.isEmpty { nothing(project) } else { page(project, inside) }
            } else if let problem { NILoadFailed(message: problem) { Task { await load() } } }
            else { ProgressView().frame(maxWidth: .infinity).padding(.top, 40) }
        }
        .task {
            await load()
            if previewOpens("PhProjectMore") { sheet = .more }
        }
        .sheet(item: $sheet) { which in
            if let project {
                switch which {
                case .more: ProjectMoreSheet(project: project) { next in
                    Task { try? await Task.sleep(for: .milliseconds(350)); sheet = next == .rename ? .rename : .people }
                }
                case .rename: ProjectNameSheet(project: project)
                case .people: ProjectPeopleSheet(project: project)
                }
            }
        }
    }

    private var ask: NIAsk {
        let context = "The person is looking at the project “\(project?.name ?? "")” (project \(id)). What they say belongs to it."
        guard let project, inside?.isEmpty != true else { return NIAsk(placeholder: "Say what belongs here", context: context) }
        return NIAsk(placeholder: project.name.count > 16 ? "Ask about this project" : "Ask about \(project.name)", context: context)
    }

    private func load() async {
        if !store.loaded { await store.refresh() }
        if !needs.loaded { await needs.refresh() }
        if !todos.loaded { await todos.refresh() }
        do {
            if store.project(id) == nil { alone = try await store.one(id) }
            inside = try await store.inside(id)
            problem = nil
        } catch is CancellationError {
        } catch { problem = AppAPI.words(error) }
    }

    @ViewBuilder private func nothing(_ project: ProjectRow) -> some View {
        VStack(spacing: 0) {
            Text("Nothing in it yet").ni(.title).accessibilityAddTraits(.isHeader)
            Text("Say what belongs here, or record a meeting about it. \(needs.agentCalled) adds the rest as it comes in.").ni(.sub).foregroundStyle(NI.quiet).padding(.top, 4).frame(maxWidth: 300)
        }
        .foregroundStyle(NI.foreground)
        .multilineTextAlignment(.center)
        .frame(maxWidth: .infinity)
        .padding(.top, 164)
        .accessibilityHint(project.name)
    }

    @ViewBuilder private func page(_ project: ProjectRow, _ inside: ProjectStore.Inside) -> some View {
        ProjectTile(project: project, size: 52)
        Text(project.name).ni(.title).foregroundStyle(NI.foreground).padding(.top, 14).accessibilityAddTraits(.isHeader)
        if let words = project.description, let first = CapturesRules.outcome(words) { Text(first).ni(.sub).foregroundStyle(NI.quiet).padding(.top, 4) }
        if !inside.todos.isEmpty {
            NIListHead("To do", count: inside.todos.count)
            ForEach(inside.todos) { row($0) }
        }
        if !inside.captures.isEmpty {
            NIListHead("Notes", count: inside.captures.count)
            ForEach(inside.captures) { capture($0) }
        }
        if !inside.files.isEmpty {
            NIListHead("Files", count: inside.files.count)
            ForEach(inside.files) { file in
                Button { AppRouter.shared.open(.drive(.document(id: file.id))) } label: { NIRow(title: file.title ?? "A document", lead: { NIIcon("file-text", size: 20) }) { EmptyView() } }.buttonStyle(.niPress)
            }
        }
        if let line = since(project) { Text(line).ni(.small).foregroundStyle(NI.quiet).padding(.top, 20) }
    }

    /// The website doesn't say who started it or who changed it last, so neither does this.
    private func since(_ project: ProjectRow) -> String? {
        guard let start = AppAPI.date(project.createdAt) else { return nil }
        let begun = "Started on \(start.formatted(.dateTime.month(.wide).day()))."
        guard let last = AppAPI.date(project.updatedAt), !Calendar.current.isDate(last, inSameDayAs: start) else { return begun }
        return "\(begun) Last changed \(TodoRules.when(last))."
    }

    @ViewBuilder private func row(_ todo: ProjectStore.Todo) -> some View {
        if let job = needs.working.first(where: { $0.source?.actionId?.lowercased() == todo.id.lowercased() }) {
            Button { AppRouter.shared.open(.todo(.work(id: job.id))) } label: {
                NIRow(title: todo.title ?? "", detail: Text([Optional("\(needs.name(of: job.aiTeamMemberId)) is on it"), job.currentStep].compactMap { $0 }.joined(separator: ", "))) { iOSAgentOrb(status: .working, size: 20) }
            }
            .buttonStyle(.niPress)
        } else {
            let id = UUID(uuidString: todo.id)
            let mine = id.flatMap(todos.todo)
            let me = WorkspaceService.shared.activeMember?.id.uuidString.lowercased()
            let who = todo.assigneeId != nil && todo.assigneeId?.lowercased() == me ? "You" : todo.assigneeName
            let detail = [who, AppAPI.date(todo.dueAt).map { who == nil ? TodoRules.day($0, allDay: todo.allDay ?? true) : MyTodos.inside($0) }].compactMap { $0 }.joined(separator: ", ")
            let done = mine?.status == .completed
            TodoLine(title: todo.title ?? "", detail: detail.isEmpty ? nil : detail, checked: done,
                     tick: mine.map { mine in { Task { if done { await todos.reopen(mine) } else { await todos.finish(mine) } } } },
                     open: id.map { id in { AppRouter.shared.open(.todo(.action(id: id))) } })
        }
    }

    private func capture(_ capture: ProjectStore.Capture) -> some View {
        let day = AppAPI.date(capture.startedAt ?? capture.recordedAt ?? capture.createdAt)
        let me = SupabaseManager.shared.personName.lowercased()
        let others = (capture.participants ?? []).compactMap { $0.name ?? $0.email }.filter { !$0.isEmpty && $0.lowercased() != me && $0.lowercased() != SupabaseManager.shared.currentUser?.email?.lowercased() }
        return Button { if let id = UUID(uuidString: capture.id) { AppRouter.shared.open(.captures(.capture(id: id))) } } label: {
            CaptureLine(title: capture.title ?? "", detail: CapturesRules.outcome(capture.summary).map { Text($0) }, others: others, trail: day.map(CapturesRules.short))
        }
        .buttonStyle(.niPress)
    }
}

struct ProjectMoreSheet: View {
    enum Next { case rename, people }
    let project: ProjectRow
    let then: (Next) -> Void
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NISheet {
            NISheetRow(icon: "pencil", title: "Rename it") { dismiss(); then(.rename) }
            NISheetRow(icon: "user-plus", title: "Let someone in") { dismiss(); then(.people) }
            if project.isOpen {
                NISheetRow(icon: "archive", title: "Close it") { Task { if await ProjectStore.shared.close(project) { dismiss(); AppRouter.shared.back() } } }
            } else {
                NISheetRow(icon: "undo-2", title: "Open it again") { Task { await ProjectStore.shared.reopen(project); dismiss() } }
            }
        }
    }
}

struct ProjectNameSheet: View {
    let project: ProjectRow
    @Environment(\.dismiss) private var dismiss
    @State private var name: String
    @State private var busy = false

    init(project: ProjectRow) {
        self.project = project
        _name = State(initialValue: project.name)
    }

    var body: some View {
        NISheet {
            NIField(label: "Its name", text: $name)
            Button("Rename it") {
                busy = true
                Task {
                    if await ProjectStore.shared.rename(project, to: name.trimmingCharacters(in: .whitespacesAndNewlines)) { dismiss() }
                    busy = false
                }
            }
            .buttonStyle(.niPrimary)
            .disabled(busy || name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            .padding(.top, 14)
        }
    }
}

/// Everyone in the space can already open a project, so letting someone in is telling them about it.
struct ProjectPeopleSheet: View {
    let project: ProjectRow
    @ObservedObject private var people = SpacePeople.shared
    @Environment(\.dismiss) private var dismiss
    @State private var busy = false

    var body: some View {
        NISheet {
            ChoiceTitle("Who gets it?")
            Text("Your whole team can open this project. Tell someone about it, and they find it under Projects.").ni(.sub).foregroundStyle(NI.quiet).padding(.bottom, 8)
            ForEach(people.others) { person in
                Button { Task { await tell(person) } } label: { NIRow(title: person.name, detail: Text("In team chat"), lead: { NIAvatar(name: person.name, size: 36) }) { EmptyView() } }.buttonStyle(.niPress)
            }
            Button { dismiss(); AppRouter.shared.open(.settings(.main)) } label: { NIRow(title: "Invite someone new", detail: Text("In Settings"), lead: { NIIcon("user-plus", size: 22).frame(width: 36) }) { NIChevron() } }.buttonStyle(.niPress)
        }
        .disabled(busy)
        .task { await people.load() }
    }

    private func tell(_ person: SpacePeople.Person) async {
        busy = true
        defer { busy = false }
        if await person.tell("Have a look at the project “\(project.name)”. It’s under Projects.") { dismiss() }
    }
}
