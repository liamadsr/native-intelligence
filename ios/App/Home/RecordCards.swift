import SwiftUI

/// What a card about one thing says. A fact nobody knows is left out.
struct CardFace {
    enum Mark { case plain, needs, good }
    enum Tile { case avatar(String), icon(AnyView), day(String, String?), orb(iOSAgentOrb.Status) }
    struct Fact: Identifiable {
        let name: String
        let value: String
        var route: AppRoute?
        var id: String { name }
    }
    struct Press: Identifiable {
        var icon: String?
        let title: String
        let act: @MainActor (CardHands) -> Void
        var id: String { title }
    }

    var head: String
    var headIcon: AnyView
    var push: String?
    var pushStrong = false
    var mark: Mark = .plain
    var tile: Tile?
    var title = ""
    var detail: String?
    var route: AppRoute?
    var words: String?
    var steps: [CardWords.Step] = []
    var page: [CardWords.Line] = []
    var table: [[String]] = []
    var numbers: [(String, String)] = []
    /// From 0 to 1.
    var bar: Double?
    var barInk: Color = NI.Ink.green
    var note: String?
    var facts: [Fact] = []
    var presses: [Press] = []
}

extension RecordKind {
    /// The icon on a card's first line.
    var mark: AnyView {
        switch self {
        case .person: AnyView(NIIcon("user", size: 18).foregroundStyle(NISection.contacts.color))
        case .company: AnyView(NIIcon("building-2", size: 18).foregroundStyle(NISection.contacts.color))
        case .deal: AnyView(NIIcon("handshake", size: 18).foregroundStyle(NISection.contacts.color))
        case .recording: AnyView(NIIcon("audio-lines", size: 18).foregroundStyle(NI.Ink.indigo))
        case .project: AnyView(NIIcon("folder-kanban", size: 18).foregroundStyle(NISection.tasks.color))
        case .website: AnyView(NIIcon("globe", size: 18).foregroundStyle(NISection.seo.color))
        case .todo: AnyView(NISectionIcon(.tasks, size: 18))
        case .meeting: AnyView(NISectionIcon(.calendar, size: 18))
        case .document, .spreadsheet, .file: AnyView(NISectionIcon(.drive, size: 18))
        case .message: AnyView(NISectionIcon(.teamChat, size: 18))
        case .agent: AnyView(NISectionIcon(.agents, size: 18))
        case .change: AnyView(NISectionIcon(.reviews, size: 18))
        case .outreach: AnyView(NISectionIcon(.outreach, size: 18))
        case .search: AnyView(NISectionIcon(.seo, size: 18))
        case .email: AnyView(NISectionIcon(.mail, size: 18))
        }
    }

    /// The icon on its tile.
    func picture(_ size: CGFloat) -> AnyView {
        switch self {
        case .recording: AnyView(NIIcon("play", size: size).foregroundStyle(NI.Ink.indigo))
        case .document: AnyView(DriveIcon(kind: .document, size: size))
        case .spreadsheet: AnyView(DriveIcon(kind: .spreadsheet, size: size))
        case .file: AnyView(DriveIcon(kind: .file, size: size))
        case .project: AnyView(NIIcon("folder-kanban", size: size).foregroundStyle(NISection.tasks.color))
        case .deal: AnyView(NIIcon("handshake", size: size).foregroundStyle(NISection.contacts.color))
        case .website: AnyView(NIIcon("globe", size: size).foregroundStyle(NISection.seo.color))
        case .todo: AnyView(NISectionIcon(.tasks, size: size))
        case .meeting: AnyView(NISectionIcon(.calendar, size: size))
        case .message: AnyView(NISectionIcon(.teamChat, size: size))
        case .agent: AnyView(NISectionIcon(.agents, size: size))
        case .change: AnyView(NISectionIcon(.reviews, size: size))
        case .outreach: AnyView(NISectionIcon(.outreach, size: size))
        case .search: AnyView(NISectionIcon(.seo, size: size))
        case .email: AnyView(NISectionIcon(.mail, size: size))
        case .person, .company: AnyView(NIIcon(self == .person ? "user" : "building-2", size: size).foregroundStyle(NISection.contacts.color))
        }
    }

    /// Its own page on the phone.
    func route(_ id: String, title: String, start: String? = nil, parent: String? = nil) -> AppRoute? {
        switch self {
        case .person: .people(.person(id: id))
        case .company: .people(.company(id: id))
        case .deal: .deals(.deal(id: id))
        case .todo: UUID(uuidString: id).map { .todo(.action(id: $0)) }
        case .meeting: CalendarRules.date(start).map { .calendar(.event(id: id, on: Calendar.current.startOfDay(for: $0))) }
        case .recording: UUID(uuidString: id).map { .captures(.capture(id: $0)) }
        case .project: .projects(.project(id: id))
        case .document: .drive(.document(id: id))
        case .spreadsheet: .drive(.spreadsheet(id: id, title: title))
        case .file: .drive(.file(id: id))
        case .agent: .agents(.agent(id: id))
        case .change: .grow(.siteChange)
        case .website: .grow(.website)
        case .outreach: .grow(.list(id: id))
        case .search: parent.map { .grow(.keyword(tracker: $0, id: id)) }
        case .email: .mail(.thread(id: id, account: nil))
        case .message: nil
        }
    }

    /// All of them, and what the line that opens them says.
    var everything: (title: String, route: AppRoute?)? {
        switch self {
        case .person: ("Open Contacts", .people(.list))
        case .company: ("Open Companies", .people(.companies))
        case .deal: ("Open Deals", .deals(.list))
        // To do is a place in the bar, not a page over it.
        case .todo: ("Open To do", nil)
        case .meeting: ("Open the calendar", .calendar(.day(nil)))
        case .recording: ("Open Captures", .captures(.list))
        case .project: ("Open Projects", .projects(.list))
        case .document, .spreadsheet, .file: ("Open Drive", .drive(.list))
        case .outreach: ("Open Outreach", .grow(.outreach))
        case .email: ("Open Mail", .mail(.list))
        default: nil
        }
    }
}

// MARK: - The card

/// One thing from the business, as it is now.
struct RecordCardView: View {
    let record: RecordCard

    var body: some View {
        // A reply that is still coming can put another record in this one's place.
        if record.kind == .todo, let id = UUID(uuidString: record.id) { TodoCard(id: id, title: record.title).id(id) }
        else { FilledCard(record: record).id("\(record.kind.rawValue) \(record.id)") }
    }
}

private struct FilledCard: View {
    let record: RecordCard
    @StateObject private var load: KeptLoad<CardFace?>
    @State private var sheet: CardSheet?
    @Environment(\.scenePhase) private var scene

    init(record: RecordCard) {
        self.record = record
        // What it said last time stands until it is read again: the card of an answer that has just ended is a new view.
        _load = StateObject(wrappedValue: {
            let load = KeptLoad<CardFace?> { try await CardReader.read(record) }
            load.value = CardReader.kept(record)
            return load
        }())
    }

    var body: some View {
        // A stack, so the card stays one view from before it is read until after.
        VStack(spacing: 0) {
            if let face = load.value {
                if let face { CardFaceView(face: face) }
            } else if !record.title.isEmpty {
                // Its name is known before the rest is, and stays if the rest can't be read.
                CardFaceView(face: CardFace(head: record.kind.word, headIcon: record.kind.mark, tile: [.person, .company].contains(record.kind) ? .avatar(record.title) : .icon(record.kind.picture(22)),
                                            title: record.title, route: record.kind.route(record.id, title: record.title, start: record.start, parent: record.parent)))
            } else {
                NICardFrame {
                    CardHead(face: CardFace(head: record.kind.word, headIcon: record.kind.mark))
                    if let problem = load.problem { NILoadFailed(message: AppAPI.words(problem)) { Task { await load.refresh() } } }
                    else { ProgressView().frame(maxWidth: .infinity, minHeight: 48) }
                }
            }
        }
        .environment(\.cardHands, CardHands(show: { sheet = $0 }, again: { Task { await load.refresh() } }))
        .task { await load.refresh() }
        .onChange(of: scene) { _, now in if now == .active { Task { await load.refresh() } } }
        .sheet(item: $sheet) { which in
            switch which {
            case .text(let message): CRMMessageSheet(message: message).ignoresSafeArea()
            case .share(let shared): CRMShareSheet(items: shared.items)
            case .move(let event): CalendarTimeSheet(event: event) { span in Task { if await CalendarStore.shared.move(event, to: span) { await load.refresh() } } }
            }
        }
    }
}

enum CardSheet: Identifiable {
    case text(CRMTextMessage), share(CRMShared), move(CalendarEvent)
    var id: String {
        switch self {
        case .text(let one): one.id.uuidString
        case .share(let one): one.id.uuidString
        case .move(let one): one.id
        }
    }
}

/// What a press on a card can do with the card itself: put a sheet over it, or read it again.
struct CardHands {
    var show: @MainActor (CardSheet) -> Void = { _ in }
    var again: @MainActor () -> Void = {}
}

extension EnvironmentValues { @Entry var cardHands = CardHands() }

private struct CardHead: View {
    let face: CardFace

    var body: some View {
        HStack(spacing: 8) {
            face.headIcon
            Text(face.head).ni(.caption).foregroundStyle(NI.quiet)
            Spacer(minLength: 8)
            if let push = face.push {
                Text(push).font(.ni(13, face.pushStrong ? .semibold : face.mark == .plain ? .regular : .medium))
                    .foregroundStyle(face.pushStrong ? NI.foreground : face.mark == .needs ? NI.selectedInk : face.mark == .good ? NI.Ink.green : NI.quiet)
            }
        }
        .padding(.bottom, 10)
        .accessibilityElement(children: .combine)
    }
}

struct CardFaceView: View {
    let face: CardFace
    @Environment(\.dynamicTypeSize) private var size

    var body: some View {
        NICardFrame {
            CardHead(face: face)
            if !face.title.isEmpty { opens { top } }
            if !face.numbers.isEmpty { opens { numbers } }
            if let words = face.words { Text(words).ni(.body).lineLimit(3).padding(.top, 10) }
            if !face.steps.isEmpty { steps }
            if !face.page.isEmpty { opens { page } }
            if !face.table.isEmpty { opens { CardTable(rows: face.table) } }
            if let bar = face.bar {
                Capsule().fill(NI.muted).frame(height: 6)
                    .overlay(alignment: .leading) { GeometryReader { Capsule().fill(face.barInk).frame(width: $0.size.width * min(max(bar, 0), 1)) } }
                    .padding(.top, 14)
                    .accessibilityHidden(true)
            }
            if let note = face.note { Text(note).ni(.sub).foregroundStyle(NI.quiet).padding(.top, 8) }
            if !face.facts.isEmpty { CardFacts(facts: face.facts) }
            if !face.presses.isEmpty { CardPresses(presses: face.presses) }
        }
    }

    @ViewBuilder private func opens(@ViewBuilder _ what: () -> some View) -> some View {
        if let route = face.route {
            Button { AppRouter.shared.open(route) } label: { what().contentShape(Rectangle()) }.buttonStyle(.niPress)
        } else { what() }
    }

    private var top: some View {
        HStack(spacing: 13) {
            if let tile = face.tile { CardTile(tile: tile) }
            VStack(alignment: .leading, spacing: 0) {
                Text(face.title).ni(.card)
                if let detail = face.detail, !detail.isEmpty { Text(detail).ni(.sub).foregroundStyle(NI.quiet).lineLimit(2) }
            }
            .multilineTextAlignment(.leading)
            .frame(maxWidth: .infinity, alignment: .leading)
            if face.route != nil { NIChevron() }
        }
        .frame(minHeight: 48)
    }

    private var numbers: some View {
        HStack(alignment: .top, spacing: 8) {
            ForEach(face.numbers, id: \.1) { number, name in
                VStack(alignment: .leading, spacing: 0) {
                    Text(number).ni(.title)
                    Text(name).ni(.caption).foregroundStyle(NI.quiet)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityElement(children: .combine)
            }
        }
    }

    private var steps: some View {
        HStack(alignment: .top, spacing: 5) {
            ForEach(Array(face.steps.enumerated()), id: \.offset) { _, step in
                VStack(alignment: .leading, spacing: 9) {
                    Capsule().fill(step.reached ? NISection.contacts.color : NI.muted).frame(height: 4)
                    Text(step.name).font(.ni(13, step.now ? .semibold : .regular)).foregroundStyle(step.now ? NI.foreground : NI.quiet)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
        .padding(.top, 14)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Stage: \(face.steps.first { $0.now }?.name ?? "")")
    }

    private var page: some View {
        VStack(alignment: .leading, spacing: 6) {
            ForEach(Array(face.page.enumerated()), id: \.offset) { _, line in
                Text(line.text).font(.ni(14, line.isHeading ? .semibold : .regular)).lineLimit(3)
            }
        }
        .multilineTextAlignment(.leading)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.vertical, 14).padding(.horizontal, 16)
        .overlay { RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(NI.line, lineWidth: 1) }
        .padding(.top, 12)
    }
}

private struct CardTile: View {
    let tile: CardFace.Tile
    var side: CGFloat = 44

    var body: some View {
        switch tile {
        case .avatar(let name): NIAvatar(name: name, size: side)
        case .icon(let icon): box { icon }
        case .day(let big, let small):
            box {
                VStack(spacing: 0) {
                    Text(big).font(.custom("NIInter-SemiBold", fixedSize: big.count > 3 ? 14 : 18))
                    if let small { Text(small).font(.custom("NIInter-Regular", fixedSize: 11)).foregroundStyle(NI.quiet) }
                }
            }
            .accessibilityHidden(true)
        case .orb(let status): box { iOSAgentOrb(status: status, size: 30) }
        }
    }

    private func box(@ViewBuilder _ what: () -> some View) -> some View {
        what().frame(width: side, height: side).background(NI.muted, in: RoundedRectangle(cornerRadius: side > 40 ? 13 : 11, style: .continuous))
    }
}

/// What is known about it, a line each: the name, then the value.
private struct CardFacts: View {
    let facts: [CardFace.Fact]
    @Environment(\.dynamicTypeSize) private var size

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            ForEach(facts) { fact in
                let layout = size.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 2)) : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: 10))
                layout {
                    Text(fact.name).foregroundStyle(NI.quiet).frame(width: size.isAccessibilitySize ? nil : 96, alignment: .leading)
                    Group {
                        if let route = fact.route {
                            Button { AppRouter.shared.open(route) } label: { Text(fact.value).fontWeight(.medium).foregroundStyle(NI.selectedInk).contentShape(Rectangle().inset(by: -8)) }.buttonStyle(.niPress)
                        } else { Text(fact.value) }
                    }
                    .multilineTextAlignment(.leading)
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                .ni(.sub)
            }
        }
        .padding(.top, 9)
        .overlay(alignment: .top) { NI.line.frame(height: 1) }
        .padding(.top, 12)
    }
}

/// Up to three things to press. The last is the one most wanted, where there are two.
private struct CardPresses: View {
    let presses: [CardFace.Press]
    @Environment(\.dynamicTypeSize) private var size
    @Environment(\.cardHands) private var hands

    var body: some View {
        let layout = size.isAccessibilitySize ? AnyLayout(VStackLayout(spacing: 8)) : AnyLayout(HStackLayout(spacing: 8))
        layout {
            ForEach(presses) { press in
                Button { press.act(hands) } label: {
                    HStack(spacing: 7) { if let icon = press.icon { NIIcon(icon, size: 18) }; Text(press.title) }
                }
                .buttonStyle(.niCard(presses.count < 3 && press.id == presses.last?.id ? .primary : .second))
            }
        }
        .padding(.top, 14)
    }
}

private struct CardTable: View {
    let rows: [[String]]

    var body: some View {
        Grid(alignment: .leading, horizontalSpacing: 18, verticalSpacing: 0) {
            ForEach(Array(rows.enumerated()), id: \.offset) { index, row in
                GridRow {
                    ForEach(Array(row.enumerated()), id: \.offset) { column, cell in
                        Text(cell).font(.ni(index == 0 ? 13 : 15, index > 0 && column == 0 ? .medium : .regular))
                            .foregroundStyle(index == 0 ? NI.quiet : NI.foreground)
                            .lineLimit(column == 0 ? 3 : 1)
                            .frame(maxWidth: column == 0 ? .infinity : nil, alignment: column == 0 ? .leading : .trailing)
                            .gridColumnAlignment(column == 0 ? .leading : .trailing)
                            .padding(.vertical, 8)
                    }
                }
                if index < rows.count - 1 { NI.line.frame(height: 1).gridCellUnsizedAxes(.horizontal) }
            }
        }
        .padding(.top, 12)
    }
}

// MARK: - A to-do

/// One to-do, with a checkbox that works.
private struct TodoCard: View {
    let id: UUID
    let title: String
    @ObservedObject private var todos = MyTodos.shared
    @ObservedObject private var needs = NeedsYou.shared
    @State private var facts: Facts?
    @State private var choosing = false
    @State private var giving = false

    private struct Facts: Decodable {
        let action: Row
        struct Row: Decodable { let projectId: String?; let projectName: String?; let sourceCaptureId: String?; let sourceCaptureTitle: String?; let assigneeName: String? }
    }

    private var todo: Action? { todos.todo(id) }

    var body: some View {
        NICardFrame {
            CardHead(face: CardFace(head: "To-do", headIcon: RecordKind.todo.mark, push: todo.flatMap(whose)))
            if let todo {
                let done = todo.status == .completed
                TodoLine(title: todo.title, detail: todo.description.flatMap { CapturesRules.outcome($0) }, checked: done,
                         // Nobody has said yes to a suggestion yet: that is on its page.
                         tick: todo.status == .suggested ? nil : { Task { if done { await todos.reopen(todo) } else { await todos.finish(todo) } } },
                         open: { AppRouter.shared.open(.todo(.action(id: id))) }, line: false)
                    .padding(.vertical, -6)
                let known = lines(todo)
                if !known.isEmpty { CardFacts(facts: known) }
                if !done, todo.status != .suggested { CardPresses(presses: presses(todo)).disabled(giving) }
            } else {
                TodoLine(title: title, open: { AppRouter.shared.open(.todo(.action(id: id))) }, line: false)
            }
        }
        .task {
            if !todos.loaded { await todos.refresh() }
            if !needs.loaded { await needs.refresh() }
            facts = try? await AppAPI.call("GET", "/api/account/actions/\(id.uuidString.lowercased())")
        }
        .sheet(isPresented: $choosing) { if let todo { DaySheet(todo: todo) } }
    }

    private func whose(_ todo: Action) -> String? {
        if todo.assigneeId == nil || todo.assigneeId == WorkspaceService.shared.activeMember?.id { return facts?.action.assigneeName.map { $0 == "You" ? "Yours" : $0 } ?? "Yours" }
        return facts?.action.assigneeName
    }

    private func lines(_ todo: Action) -> [CardFace.Fact] {
        var all: [CardFace.Fact] = []
        if let due = todo.dueAt { all.append(.init(name: "Due", value: TodoRules.day(due, allDay: todo.allDay))) }
        if let from = facts?.action, let capture = from.sourceCaptureId.flatMap(UUID.init(uuidString:)), let name = from.sourceCaptureTitle { all.append(.init(name: "From", value: name, route: .captures(.capture(id: capture)))) }
        if let project = facts?.action.projectId, let name = facts?.action.projectName { all.append(.init(name: "For", value: name, route: .projects(.project(id: project)))) }
        return all
    }

    private func presses(_ todo: Action) -> [CardFace.Press] {
        var all = [CardFace.Press(icon: "calendar", title: "Another day") { _ in choosing = true }]
        let taken = needs.working.contains { $0.source?.actionId?.lowercased() == id.uuidString.lowercased() }
        if let agent = needs.agent, !taken {
            all.append(.init(title: "\(agent.name) can do it") { _ in
                giving = true
                Task { if await todos.give(todo, toAgent: agent) { await needs.refresh() }; giving = false }
            })
        }
        return all
    }
}

// MARK: - Several

/// Several things in one card, a line each. Different kinds say what they are.
struct ListCardView: View {
    let list: ListCard
    @ObservedObject private var todos = MyTodos.shared
    /// The people on it who wait for an answer, by id.
    @State private var leads: [String: LeadRow] = [:]
    @State private var open = 0

    private var rows: [ListCard.Row] { Array(list.rows.prefix(6)) }
    private var areLeads: Bool { list.kind == .person && !rows.isEmpty && list.count == rows.count && rows.allSatisfy { leads[$0.id.lowercased()]?.group == "yours" } }

    var body: some View {
        NICardFrame {
            CardHead(face: CardFace(head: areLeads ? "Leads waiting on you" : title, headIcon: areLeads ? AnyView(NIIcon("phone-incoming", size: 18).foregroundStyle(NISection.contacts.color)) : headIcon,
                                    push: list.rows.isEmpty ? nil : "\(list.count)"))
            if rows.isEmpty { Text("Nothing here.").ni(.sub).foregroundStyle(NI.quiet) }
            ForEach(Array(rows.enumerated()), id: \.offset) { index, row in line(row, last: index == rows.count - 1) }
            if let all, !rows.isEmpty { more(all) }
        }
        .task {
            if rows.contains(where: { $0.kind == .todo }), !todos.loaded { await todos.refresh() }
            guard list.kind == .person, let found: LeadList = try? await AppAPI.call("GET", "/api/account/leads") else { return }
            leads = Dictionary(found.leads.map { ($0.id.lowercased(), $0) }) { a, _ in a }
            open = found.leads.filter { ["yours", "theirs"].contains($0.group) }.count
        }
    }

    private var title: String {
        if !list.title.isEmpty { return list.title }
        // Records put up together are about the first of them, when that is someone or something.
        if list.isMixed, let first = list.rows.first(where: { [.company, .person, .project, .deal].contains($0.kind) }) { return first.title }
        return list.kind.map { "\($0.word)s" } ?? "Found"
    }

    private var headIcon: AnyView {
        if let kind = list.kind { return kind.mark }
        if list.isMixed, let kind = list.rows.first(where: { $0.title == title })?.kind { return kind.mark }
        return AnyView(NISectionIcon(.tasks, size: 18))
    }

    @ViewBuilder private func line(_ row: ListCard.Row, last: Bool) -> some View {
        if row.kind == .todo, let id = UUID(uuidString: row.id) {
            let todo = todos.todo(id), done = todo?.status == .completed
            TodoLine(title: todo?.title ?? row.title, detail: todo?.dueAt.map { TodoRules.day($0, allDay: todo?.allDay ?? true) } ?? row.detail, late: !done && (todo?.dueAt ?? .distantFuture) < Calendar.current.startOfDay(for: .now), checked: done,
                     tick: todo.flatMap { one in one.status == .suggested ? nil : { Task { if done { await todos.reopen(one) } else { await todos.finish(one) } } } },
                     open: { AppRouter.shared.open(.todo(.action(id: id))) }, line: !last)
        } else if let route = areLeads ? .leads(.lead(id: row.id)) : row.kind?.route(row.id, title: row.title, start: row.start) {
            Button { AppRouter.shared.open(route) } label: { plain(row, last: last).contentShape(Rectangle()) }.buttonStyle(.niPress)
        } else { plain(row, last: last) }
    }

    private func plain(_ row: ListCard.Row, last: Bool) -> some View {
        let lead = areLeads ? leads[row.id.lowercased()] : nil
        let detail = lead?.request ?? (list.isMixed ? [row.kind?.word, row.detail].compactMap { $0 }.joined(separator: ". ") : row.detail)
        return NIRow(title: row.title, detail: detail.flatMap { $0.isEmpty ? nil : Text($0) }, minHeight: 56, line: !last, detailLines: 1) {
            if let kind = row.kind { CardTile(tile: [.person, .company].contains(kind) ? .avatar(row.title) : .icon(kind.picture(20)), side: 36) }
        } trail: { if let waited = LeadWords.waited(since: AppAPI.date(lead?.waitingSince)) { Text(waited) } }
    }

    private var all: (title: String, go: @MainActor () -> Void)? {
        if areLeads { return (open > rows.count ? "See all \(open) open leads" : "Open Leads", { AppRouter.shared.open(.leads(.list)) }) }
        if list.isMixed { return ("Search everything", { AppRouter.shared.open(.search) }) }
        guard let (title, route) = list.kind?.everything else { return nil }
        return (title, { if let route { AppRouter.shared.open(route) } else { AppRouter.shared.go(to: .todo) } })
    }

    private func more(_ all: (title: String, go: @MainActor () -> Void)) -> some View {
        Button { all.go() } label: {
            HStack { Text(all.title).font(.ni(15, .medium)); Spacer(); NIIcon("chevron-right", size: 18) }
                .foregroundStyle(NI.selectedInk).frame(minHeight: 46).contentShape(Rectangle())
        }
        .buttonStyle(.niPress)
        .overlay(alignment: .top) { NI.line.frame(height: 1) }
        .padding(.top, 4).padding(.bottom, -8)
    }
}
