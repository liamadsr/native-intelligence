import SwiftUI

/// The conversations with single agents, one for each while the app is open.
@MainActor
enum AgentThreads {
    private static var chats: [String: iOSEveChatViewModel] = [:]

    /// They are the person's own: nobody else on this phone opens them.
    static func forget() { chats = [:] }

    static func chat(_ id: String) -> iOSEveChatViewModel {
        let key = "\(AppAPI.workspace?.uuidString ?? "") \(id)"
        if let chat = chats[key] { return chat }
        let chat = iOSEveChatViewModel()
        chats[key] = chat
        return chat
    }

    /// Opens the agent's own thread, where what is said goes to that agent.
    static func open(_ seat: AgentSeat) async throws -> iOSEveChatViewModel {
        let chat = chat(seat.id)
        guard let id = UUID(uuidString: seat.id), let workspace = AppAPI.workspace else { throw EveHTTPError(status: 404, code: nil, message: "This agent can’t be reached from here.") }
        if chat.selectedAgent?.id != id || chat.lastError != nil && chat.messages.isEmpty {
            await chat.selectAgent(iOSChatAgent(id: id, name: seat.name, detail: seat.about, workspaceID: workspace, kind: .teammate))
        }
        // Without its thread the words would land in a conversation of nobody's.
        #if DEBUG
        if PreviewServer.on { return chat }
        #endif
        if chat.currentSessionId == nil || chat.selectedAgent?.id != id { throw EveHTTPError(status: 0, code: nil, message: chat.lastError ?? "Couldn’t open this agent’s conversation.") }
        return chat
    }

    static func give(_ seat: AgentSeat, _ job: String) async -> Bool {
        do {
            try await open(seat).say(job)
            AppRouter.shared.open(.agents(.thread(id: seat.id)))
            return true
        } catch {
            Toasts.shared.show(AppAPI.words(error))
            return false
        }
    }
}

/// One agent: what it is on, and what it did lately.
struct AgentPage: View {
    let id: String
    @StateObject private var load: KeptLoad<AgentsAPI.One>
    @State private var showingMore = false
    @State private var naming = false
    @State private var removing = false

    init(id: String) {
        self.id = id
        _load = StateObject(wrappedValue: KeptLoad { try await AgentsAPI.one(id) })
    }

    private var seat: AgentSeat? { load.value?.teammate }

    var body: some View {
        NIPage(leading: .back, ask: ask, refresh: { await load.refresh() }) { EmptyView() } trailing: {
            NIRoundButton(icon: "ellipsis", label: "More") { showingMore = true }
        } content: {
            KeptContent(load) { one in
                let now = one.items.first(where: \.isWorking)
                VStack(spacing: 0) {
                    iOSAgentOrb(status: now == nil ? .resting : .working, size: 96)
                    Text(one.teammate?.name ?? "Agent").ni(.title).padding(.top, 26).accessibilityAddTraits(.isHeader)
                    Text(now?.title ?? one.teammate?.about ?? "").ni(.sub).foregroundStyle(NI.quiet).padding(.top, 4)
                }
                .multilineTextAlignment(.center)
                .frame(maxWidth: .infinity)
                .padding(.top, 20).padding(.bottom, 10)
                NIListHead("Lately")
                if one.items.isEmpty { Text("Nothing yet. Give it a job below.").ni(.body).foregroundStyle(NI.quiet).padding(.vertical, 9) }
                ForEach(one.items.prefix(12)) { job in
                    StepLine(text: job.title ?? "A job", detail: job.line) { mark(job) }
                }
                if let seat = one.teammate {
                    Button { AppRouter.shared.open(.agents(.thread(id: seat.id))) } label: { NIRow(title: "Your conversation with it", trail: { NIChevron() }) }
                        .buttonStyle(.niPress).padding(.top, 14)
                }
            }
        }
        .sheet(isPresented: $showingMore) { more }
        .sheet(isPresented: $naming) {
            RenameSheet(question: "What should it be called?", detail: "Everyone in this space sees this name.", name: seat?.name ?? "") { name in
                try await AgentsAPI.rename(id, to: name)
                await load.refresh()
            }
        }
        .confirmationDialog("Take it off the team?", isPresented: $removing, titleVisibility: .visible) {
            Button("Take it off the team", role: .destructive) { remove() }
        } message: { Text("Its conversations and what it remembers go for good. The work it made stays.") }
        #if DEBUG
        .task { if PreviewServer.value("-previewPage") == "PhAgentMore" { showingMore = true } }
        #endif
    }

    @ViewBuilder private func mark(_ job: AgentJob) -> some View {
        if job.isWorking { iOSAgentOrb(status: .working, size: 20) }
        else if ["needs_input", "needs_review"].contains(job.status) { NIIcon("clock", size: 20).foregroundStyle(NI.Ink.amber) }
        else if job.status == "failed" { NIIcon("circle-alert", size: 20).foregroundStyle(NI.Ink.red) }
        else if ["canceled", "skipped"].contains(job.status) { NIIcon("x", size: 20).foregroundStyle(NI.quiet) }
        else { NIIcon("check", size: 20).foregroundStyle(NI.Ink.green) }
    }

    private var more: some View {
        NISheet {
            if seat?.canChange == true {
                NISheetRow(icon: "pencil", title: "Rename it") { showingMore = false; after { naming = true } }
                NISheetRow(icon: "trash-2", title: "Take it off the team") { showingMore = false; after { removing = true } }
            } else {
                NISheetRow(icon: "square-pen", title: "Give it a job") { showingMore = false; if let seat { AppRouter.shared.open(.agents(.thread(id: seat.id))) } }
                Text("This one comes with Native Intelligence, or an admin looks after it on the computer. It can’t be renamed or removed here.")
                    .ni(.small).foregroundStyle(NI.quiet).padding(.top, 12)
            }
        }
    }

    /// One sheet has to be gone before the next can come.
    private func after(_ show: @escaping () -> Void) {
        Task { try? await Task.sleep(for: .milliseconds(450)); show() }
    }

    private func remove() {
        Task {
            do {
                try await AgentsAPI.remove(id)
                Toasts.shared.show("It’s off the team. What it made stays.")
                AppRouter.shared.back()
            } catch { Toasts.shared.show(AppAPI.words(error)) }
        }
    }

    private var ask: NIAsk {
        var ask = NIAsk(placeholder: "Give it a job", context: "The person is on the page of the agent \(seat?.name ?? "") (id \(id)).", plus: false)
        ask.submit = { words in
            guard let seat else { Toasts.shared.show("One moment, still loading."); return false }
            return await AgentThreads.give(seat, words)
        }
        return ask
    }
}

/// The conversation with one agent.
struct AgentThreadPage: View {
    let id: String
    @ObservedObject private var chat: iOSEveChatViewModel
    @State private var seat: AgentSeat?
    @State private var problem: String?

    init(id: String) {
        self.id = id
        chat = AgentThreads.chat(id)
    }

    var body: some View {
        NIPageFrame(leading: .back, ask: ask) { NIBarTitle(seat?.name ?? chat.selectedAgent?.name ?? "") } trailing: { EmptyView() } content: {
            if let problem {
                NILoadFailed(message: problem) { Task { await load() } }.padding(.horizontal, 20)
            } else { Conversation(chat: chat) }
        }
        .task { await load() }
    }

    private func load() async {
        problem = nil
        do {
            seat = try await AgentsAPI.one(id).teammate
            if let seat { _ = try await AgentThreads.open(seat) }
        } catch { if !Task.isCancelled { problem = AppAPI.words(error) } }
    }

    private var ask: NIAsk {
        var ask = NIAsk(placeholder: "Give it a job", talk: false, plus: false, reply: chat.replying, chat: chat)
        ask.submit = { words in
            guard let seat else { Toasts.shared.show("One moment, still loading."); return false }
            do { try await AgentThreads.open(seat).say(words, reply: chat.replying); return true } catch { Toasts.shared.show(AppAPI.words(error)); return false }
        }
        return ask
    }
}
