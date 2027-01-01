import SwiftUI

/// One deal: where it stands, what it is worth, what comes next.
struct DealPage: View {
    let id: String
    @State private var board: DealBoard?
    @State private var todos: [DealsAPI.About] = []
    @State private var papers: [DealsAPI.Linked] = []
    @State private var files: [DriveFile] = []
    @State private var problem: String?
    @State private var sheet: Sheet?
    @State private var renaming = false
    @State private var newName = ""
    @State private var moving = false

    private enum Sheet: Identifiable {
        case more, share(CRMShared)
        var id: String { switch self { case .more: "more"; case .share: "share" } }
    }

    private var deal: Deal? { board?.deals.first { $0.id == id } }

    var body: some View {
        NIPage(leading: .back, ask: NIAsk(placeholder: "Ask, or change it", context: deal.map { "The person is on the page of the deal \($0.title) (deal id \(id), table id \(board?.pipeline.id ?? ""))." }),
               refresh: { await load() }) { EmptyView() } trailing: {
            if deal != nil { NIRoundButton(icon: "ellipsis", label: "More") { sheet = .more } }
        } content: {
            if let board, let deal { content(deal, board) }
            else if board != nil { NIEmpty(title: "This deal isn’t here any more") }
            else { CRMFirstRead(problem: problem) { await load() } }
        }
        .task {
            await load()
            if crmPreviewShows("PhDealMore") { sheet = .more }
        }
        .sheet(item: $sheet) { sheet in
            switch sheet {
            case .more: more
            case .share(let shared): CRMShareSheet(items: shared.items)
            }
        }
        .alert("Change the name", isPresented: $renaming) {
            TextField("Name", text: $newName)
            Button("Keep it") {
                let name = newName.trimmingCharacters(in: .whitespacesAndNewlines)
                guard !name.isEmpty, name != deal?.title else { return }
                Task { await change(["title": name], saying: "It’s “\(name)” now") }
            }
            Button("Cancel", role: .cancel) {}
        }
    }

    @ViewBuilder private func content(_ deal: Deal, _ board: DealBoard) -> some View {
        CRMPageName(text: deal.title)
        stages(deal, board).padding(.top, 14).padding(.bottom, 6)
        if let value = deal.value { NIPair("Worth", value.words) }
        ForEach(deal.contacts.filter { board.names[$0] != nil }, id: \.self) { who("Who", board.names[$0] ?? "", .people(.person(id: $0))) }
        ForEach(deal.companies.filter { board.names[$0] != nil }, id: \.self) { who(deal.contacts.isEmpty ? "Who" : "Company", board.names[$0] ?? "", .people(.company(id: $0))) }
        if let date = AppAPI.date(deal.expectedClose) { NIPair("Decides by", DealsAPI.day(date)) }
        let words = board.words[id] ?? [:]
        ForEach(board.fields.filter { !["stage", "value", "contacts", "company", "expected_close", "notes"].contains($0.key) }, id: \.key) { field in
            if let say = words[field.key] { NIPair(field.label, say) }
        }
        if let notes = words["notes"] { CRMFactBox(text: notes).padding(.top, 18) }
        if !todos.isEmpty {
            NIListHead("Next")
            ForEach(todos) { DealTodoRow(todo: $0) { await around() } }
        }
        if !papers.isEmpty || !files.isEmpty {
            NIListHead("Files")
            ForEach(papers) { paper in
                CRMOpenRow(title: paper.label ?? "Document", route: .drive(paper.type == "document" ? .document(id: paper.id) : .spreadsheet(id: paper.id, title: paper.label ?? "Spreadsheet"))) { NISectionIcon(.drive, size: 21) }
            }
            ForEach(files) { file in
                CRMOpenRow(title: file.fileName ?? "File", detail: DriveWords.size(file.fileSizeBytes).map(Text.init), route: .drive(.file(id: file.id))) { DriveIcon(kind: file.kind, size: 21) }
            }
        }
    }

    /// The stages side by side while they fit; else the one it is in, with the others behind it.
    @ViewBuilder private func stages(_ deal: Deal, _ board: DealBoard) -> some View {
        let all = board.pipeline.stages.filter { $0.kind != "lost" || $0.name == deal.stage }
        let short = all.map { ($0.name, $0.name.split(separator: ",").first.map(String.init) ?? $0.name) }
        let pick = Binding(get: { deal.stage }, set: { stage in if stage != deal.stage { Task { await move(to: stage) } } })
        if short.count <= 5, short.reduce(0, { $0 + $1.1.count }) <= 34 {
            NISegments(options: short.map { (value: $0.0, label: $0.1) }, selection: pick).disabled(!board.canEdit || moving)
        } else {
            Menu {
                Picker("Stage", selection: pick) { ForEach(board.pipeline.stages, id: \.name) { Text($0.name).tag($0.name) } }
            } label: {
                HStack(spacing: 8) {
                    Text(deal.stage.isEmpty ? "No stage" : deal.stage).ni(.bodyMedium)
                    NIIcon("chevron-down", size: 18)
                }
                .foregroundStyle(NI.foreground).padding(.horizontal, 18).frame(minHeight: 44).background(NI.muted, in: Capsule())
            }
            .disabled(!board.canEdit || moving)
            .accessibilityLabel("Stage, \(deal.stage)")
        }
    }

    private func who(_ name: String, _ value: String, _ route: AppRoute) -> some View {
        Button { AppRouter.shared.open(route) } label: { 
            HStack(alignment: .firstTextBaseline, spacing: 16) {
                Text(name).ni(.body).foregroundStyle(NI.quiet)
                Spacer(minLength: 0)
                Text(value).ni(.bodyMedium).foregroundStyle(NI.foreground).multilineTextAlignment(.trailing)
            }
            .padding(.vertical, 12)
            .overlay(alignment: .bottom) { NI.line.frame(height: 1) }
            .contentShape(Rectangle())
        }.buttonStyle(.niPress)
    }

    private var more: some View {
        NISheet {
            if board?.canEdit == true {
                NISheetRow(icon: "pencil", title: "Change the name") { leave { newName = deal?.title ?? ""; renaming = true } }
            }
            NISheetRow(icon: "share", title: "Share it", detail: "A link for the people you work with") {
                leave {
                    guard var link = URLComponents(url: EveChatAPI.appBaseURL.appendingPathComponent("account"), resolvingAgainstBaseURL: false) else { return }
                    link.queryItems = [URLQueryItem(name: "data_row", value: id)]
                    if let url = link.url { sheet = .share(CRMShared(items: [url])) }
                }
            }
            if board?.canEdit == true, let lost = board?.pipeline.stages.first(where: { $0.kind == "lost" })?.name, deal?.stage != lost {
                NISheetRow(icon: "x", title: "They said no") { leave { Task { await move(to: lost) } } }
            }
        }
    }

    private func leave(_ then: @escaping @MainActor () -> Void) {
        sheet = nil
        Task { try? await Task.sleep(for: .milliseconds(350)); then() }
    }

    // MARK: - Reading and changing

    private func load() async {
        do {
            board = try await DealsAPI.board(of: id)
            problem = nil
            await around()
        } catch {
            problem = AppAPI.words(error)
            if board != nil, !(error is CancellationError) { Toasts.shared.show(AppAPI.words(error)) }
        }
    }

    /// What hangs on the deal. The page stands without it.
    private func around() async {
        async let todos = try? DealsAPI.todos(id)
        async let papers = try? DealsAPI.papers(id)
        async let files = try? DealsAPI.files(id)
        let (a, b, c) = await (todos, papers, files)
        if let a { self.todos = a }
        if let b { self.papers = b }
        if let c { self.files = c }
    }

    private func move(to stage: String) async {
        let title = deal?.title ?? "It"
        let lost = board?.pipeline.stages.first { $0.name == stage }?.kind == "lost"
        await change(["values": ["stage": stage]], saying: lost ? "Closed \(title)" : "\(title) is in \(stage)")
    }

    private func change(_ what: [String: Any], saying words: String) async {
        guard let board, !moving else { return }
        moving = true
        defer { moving = false }
        do {
            let table = board.pipeline.id
            let done = try await DealsAPI.change(table, version: board.version, ["op": "update_row", "row_id": id].merging(what) { a, _ in a })
            DealsAPI.offerUndo(words, table, done) { await load() }
            await load()
        } catch { Toasts.shared.show(AppAPI.words(error)) }
    }
}

/// A to-do about the deal, with its box.
private struct DealTodoRow: View {
    let todo: DealsAPI.About
    let changed: @MainActor () async -> Void
    @State private var done = false

    var body: some View {
        HStack(spacing: 12) {
            Button { finish() } label: { NICheckbox(checked: done).frame(width: 22, height: 44) }
                .buttonStyle(.niPress).disabled(done).accessibilityLabel("Done: \(todo.title ?? "")")
            Button { if let id = UUID(uuidString: todo.id) { AppRouter.shared.open(.todo(.action(id: id))) } } label: {
                VStack(alignment: .leading, spacing: 1) {
                    Text(todo.title ?? "To do").ni(.body).foregroundStyle(done ? NI.quiet : NI.foreground).multilineTextAlignment(.leading)
                    let line = [todo.assignee?.displayName.map { $0 == SupabaseManager.shared.personName ? "You" : $0 }, AppAPI.date(todo.dueAt).map { DriveWords.day($0) == "today" ? "today" : $0.formatted(.dateTime.month(.abbreviated).day()) }].compactMap { $0 }.joined(separator: ", ")
                    if !line.isEmpty { Text(line).ni(.small).foregroundStyle(NI.quiet) }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(Rectangle())
            }
            .buttonStyle(.niPress)
        }
        .padding(.vertical, 10)
        .frame(minHeight: 64)
        .overlay(alignment: .bottom) { NI.line.frame(height: 1) }
    }

    private func finish() {
        guard let id = UUID(uuidString: todo.id) else { return }
        done = true
        Task {
            do {
                _ = try await ActionsService.shared.completeAction(id: id)
                Toasts.shared.show("Done") {
                    _ = try? await ActionsService.shared.uncompleteAction(id: id)
                    await changed()
                }
                await changed()
            } catch {
                done = false
                Toasts.shared.show(AppAPI.words(error))
            }
        }
    }
}
