import SwiftUI

/// Everything there is to do, by who has to move: the person, their agents, or the person by hand.
struct TodoHome: View {
    @ObservedObject private var needs = NeedsYou.shared
    @ObservedObject private var call = AgentCall.shared

    @State private var show = TodoRules.Show.everything
    @State private var choosing = false

    var body: some View {
        NIPage("To do", leading: .menu, ask: ask, tabs: true, refresh: TodoLists.refresh) {
            NIRoundButton(icon: "list-filter", label: "Show only some") { choosing = true }
        } content: {
            if show != .everything {
                HStack(spacing: 4) {
                    Text(show.title).ni(.sub).foregroundStyle(NI.quiet)
                    Spacer()
                    Button("Show everything") { show = .everything }.buttonStyle(.niSmall(.plain))
                }
            }
            TodoLists(show: show)
        }
        .sheet(isPresented: $choosing) {
            NISheet {
                ChoiceTitle("What do you want to see?")
                ForEach(TodoRules.Show.allCases, id: \.self) { choice in ChoiceRow(title: choice.title, detail: about(choice), on: show == choice) { show = choice } }
            }
        }
        .task {
            if previewOpens("PhTodoShow") { choosing = true }
            await TodoLists.refresh()
        }
    }

    private var ask: NIAsk {
        var ask = NIAsk(placeholder: "Add something to do", context: "The person is on their To do page.")
        // During a talk the words belong to the talk.
        if !call.isOn { ask.submit = { words in await MyTodos.shared.add(words) } }
        return ask
    }

    private func about(_ choice: TodoRules.Show) -> String {
        switch choice {
        case .everything: TodoRules.waiting(needs.count)
        case .mine: "What you do by hand"
        case .today: "Due today or late"
        case .important: "What costs money or goes to a customer on top"
        }
    }
}

/// The lists themselves: on To do, and on the agent's page in the bar that has one.
struct TodoLists: View {
    var show = TodoRules.Show.everything
    /// On the agent's page: what was made for the person is here too, and team messages have their own place.
    var onAgent = false
    @ObservedObject private var needs = NeedsYou.shared
    @ObservedObject private var todos = MyTodos.shared
    @ObservedObject private var projects = ProjectStore.shared
    @ObservedObject private var incoming = Incoming.shared
    @ObservedObject private var made = MadeStore.shared

    private var mine: [Action] {
        let all = todos.mine(without: needs.working)
        switch show {
        case .today: return all.filter { TodoRules.isDue($0.dueAt) }
        case .important: return all.enumerated().sorted { ($1.element.priority.ordinal, $0.offset) < ($0.element.priority.ordinal, $1.offset) }.map(\.element)
        default: return all
        }
    }

    /// The agent's cards have no day, so Today keeps to the list that does.
    private var waiting: [NeedItem] {
        switch show {
        case .mine, .today: []
        case .everything: needs.items
        case .important:
            needs.items.enumerated().sorted {
                (TodoRules.weight(kind: $0.element.kind, title: $0.element.title, detail: $0.element.detail), $0.offset) < (TodoRules.weight(kind: $1.element.kind, title: $1.element.title, detail: $1.element.detail), $1.offset)
            }.map(\.element)
        }
    }
    private var came: [IncomingItem] { incoming.items(needs: needs).filter { !onAgent || $0.type != "team_chat_message" } }
    private var ready: Bool { needs.loaded && todos.loaded }
    /// Agents at work, a heading for each.
    private var byAgent: [(name: String, jobs: [NeedsYou.WorkRow])] {
        Dictionary(grouping: needs.working) { needs.name(of: $0.aiTeamMemberId) }.map { ($0.key, $0.value) }.sorted { $0.name < $1.name }
    }

    var body: some View {
        if !onAgent, ready, show == .everything, needs.items.isEmpty, mine.isEmpty, came.isEmpty { everything } else { lists }
    }

    static func refresh() async {
        async let cards: Void = NeedsYou.shared.refresh()
        async let list: Void = MyTodos.shared.refresh()
        async let names: Void = ProjectStore.shared.refresh()
        async let came: Void = Incoming.shared.load()
        async let made: Void = NIBar.used == .agent ? MadeStore.shared.load() : ()
        _ = await (cards, list, names, came, made)
    }

    // MARK: - The lists

    @ViewBuilder private var lists: some View {
        if !waiting.isEmpty {
            if !onAgent { AgentCard(status: .needs, title: "Go through them together", detail: TodoRules.together(needs.count), action: together) { NIWave() }
                .padding(.top, 2) }
            NIListHead("Needs you", count: needs.count)
            ForEach(waiting) { item in
                Button { AppRouter.shared.open(.todo(.needs(id: item.id))) } label: {
                    NIRow(title: item.title, detail: status(item)) { NISectionIcon(item.section) }
                }
                .buttonStyle(.niPress)
            }
        }
        if let problem = needs.problem, !needs.loaded { NILoadFailed(message: problem) { Task { await Self.refresh() } } }
        else if let problem = todos.problem, !todos.loaded { NILoadFailed(message: problem) { Task { await Self.refresh() } } }
        else if !ready { ProgressView().frame(maxWidth: .infinity).padding(.top, 40) }
        if onAgent, !made.new.isEmpty {
            NIListHead("Ready to look at", count: made.new.count, actionLabel: "See all") { AppRouter.shared.go(to: .made) }
            ForEach(made.new.prefix(3)) { card in
                Button { made.open(card) } label: {
                    NIRow(title: card.title, detail: Text(card.line)) { DriveIcon(kind: .document) }
                }
                .buttonStyle(.niPress)
            }
        }
        if show == .everything, !came.isEmpty {
            NIListHead("Incoming", count: came.count, actionLabel: "See all") { AppRouter.shared.open(.todo(.incoming)) }
            ForEach(came.prefix(3)) { IncomingRow(item: $0) }
        }
        if show == .everything || show == .important { jobs }
        if todos.loaded {
            NIListHead("Yours", count: mine.count, actionLabel: "Add") { AskDrafts.shared.offered = "" }
            ForEach(mine) { TodoLine(todo: $0, detail: under($0)) }
            if mine.isEmpty { Text(show == .today ? "Nothing is due today." : "Nothing of your own.").ni(.sub).foregroundStyle(NI.quiet).padding(.vertical, 10) }
        }
        if show == .everything || show == .important { rest }
    }

    /// Its day, and the project it belongs to.
    private func under(_ todo: Action) -> String? {
        let parts = [todo.dueAt.map { TodoRules.day($0, allDay: todo.allDay) }, todo.projectId.flatMap { projects.project($0.uuidString)?.name }].compactMap { $0 }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }

    @ViewBuilder private var jobs: some View {
        ForEach(byAgent, id: \.name) { agent in
            NIListHead("\(agent.name) is on it", count: agent.jobs.count)
            ForEach(agent.jobs) { job in
                Button { AppRouter.shared.open(.todo(.work(id: job.id))) } label: {
                    NIRow(title: job.title ?? "A job", detail: job.currentStep.map(Text.init)) { iOSAgentOrb(status: .working, size: 20) }
                }
                .buttonStyle(.niPress)
            }
        }
    }

    /// What isn't theirs yet, what is somebody else's, and what is done.
    @ViewBuilder private var rest: some View {
        if !todos.suggested.isEmpty {
            NIListHead("Suggested", count: todos.suggested.count)
            ForEach(todos.suggested) { SuggestedLine(todo: $0) }
        }
        if !todos.others.isEmpty {
            NIListHead("Others are on it", count: todos.others.count)
            ForEach(todos.others) { TodoLine(todo: $0) }
        }
        if !todos.done.isEmpty {
            Button { AppRouter.shared.open(.todo(.done)) } label: {
                NIRow(title: "Done", line: false, lead: { NIIcon("check", size: 20).foregroundStyle(NI.quiet) }) { Text("\(todos.done.count)") }
            }
            .buttonStyle(.niPress)
            .padding(.top, 12)
        }
    }

    private func status(_ item: NeedItem) -> Text {
        let status = Text(item.status).fontWeight(.medium).foregroundStyle(NI.selectedInk)
        guard let detail = item.detail, !detail.isEmpty else { return status }
        return Text("\(status) · \(detail)")
    }

    /// Starts a talk about them, in the conversation.
    private func together() {
        let list = needs.items.map { "\($0.title) (\($0.source.called) \($0.draftRow ?? $0.id))" }.joined(separator: "; ")
        let about = "Going through what needs the person, one at a time: \(list)"
        AgentCall.shared.start(about: about)
        guard AgentCall.shared.isOn else { return }
        AppRouter.shared.go(to: .home)
        Task { _ = await AgentCall.shared.typed("Let’s go through what needs me, one at a time.", about: about) }
    }

    // MARK: - Nothing left

    @ViewBuilder private var everything: some View {
        VStack(spacing: 0) {
            iOSAgentOrb(status: .done, size: 96)
            Text("That’s everything")
                .font(.custom("NINotoSerif-Light", size: 30, relativeTo: .title)).tracking(-0.6)
                .foregroundStyle(NI.foreground)
                .padding(.top, 44)
                .accessibilityAddTraits(.isHeader)
            Text(TodoRules.stillOn(needs.working.count, agent: byAgent.count == 1 ? byAgent[0].name : needs.agentCalled))
                .ni(.body).foregroundStyle(NI.quiet).padding(.top, 10).frame(maxWidth: 270)
        }
        .multilineTextAlignment(.center)
        .frame(maxWidth: .infinity)
        .padding(.top, 150)
        .padding(.bottom, 40)
        // Drawn alone on the page: the jobs it speaks of are a scroll away.
        jobs
        rest
    }
}

/// Something the agent heard and nobody has said yes to yet.
struct SuggestedLine: View {
    let todo: Action

    var body: some View {
        HStack(spacing: 4) {
            Button { AppRouter.shared.open(.todo(.action(id: todo.id))) } label: {
                NIRow(title: todo.title, detail: todo.dueAt.map { Text(TodoRules.day($0, allDay: todo.allDay)) }, line: false)
            }
            .buttonStyle(.niPress)
            NIRoundButton(icon: "x", label: "Leave out \(todo.title)", floating: false, ink: NI.quiet) { Task { await MyTodos.shared.turnDown(todo) } }
            NIRoundButton(icon: "plus", label: "Put \(todo.title) on my list", floating: false) { Task { await MyTodos.shared.keep(todo) } }
        }
        .overlay(alignment: .bottom) { NI.line.frame(height: 1) }
    }
}

/// What is done, newest first. A box taken off puts it back on the list.
struct DonePage: View {
    @ObservedObject private var todos = MyTodos.shared

    var body: some View {
        NIPage("Done", refresh: { await todos.refresh() }) {
            if todos.done.isEmpty { NIEmpty(title: "Nothing is done yet.") }
            LazyVStack(spacing: 0) {
                ForEach(todos.done) { todo in
                    TodoLine(todo: todo, detail: todo.completedAt.map { "Done \(TodoRules.when($0))" })
                }
            }
        }
        .task { if !todos.loaded { await todos.refresh() } }
    }
}
