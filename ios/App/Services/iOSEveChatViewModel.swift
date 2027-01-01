import Foundation
import Combine
import Supabase

struct iOSChatAgent: Identifiable, Equatable {
    enum Kind: String { case teammate, persona }
    let id: UUID
    let name: String
    let detail: String
    let workspaceID: UUID
    let kind: Kind
}

struct iOSChatHistoryItem: Identifiable {
    let id: UUID
    let title: String?
    let preview: String?
    let legacy: Bool
    var at: Date?

    var name: String { [title, preview].compactMap { $0 }.first { !$0.isEmpty } ?? "A chat" }
}

/// Native presentation of the web's conversations and teammate threads.
@MainActor
final class iOSEveChatViewModel: ObservableObject {
    @Published private(set) var messages: [AgentMessage] = []
    @Published private(set) var currentSessionId: UUID?
    @Published private(set) var chatSessions: [iOSChatHistoryItem] = []
    @Published private(set) var historyFailed = false
    @Published private(set) var agents: [iOSChatAgent] = []
    @Published private(set) var selectedAgent: iOSChatAgent?
    @Published private(set) var isLoadingAgents = false
    @Published private(set) var agentLoadError: String?
    @Published private(set) var isLoadingThread = false
    @Published private(set) var isProcessing = false
    @Published private(set) var lastError: String?
    @Published private(set) var streamingContent: String?
    @Published private(set) var streamingToolCalls: [StreamingToolCall] = []
    @Published private(set) var inputRequests: [EveInputRequest] = []
    @Published var userInput = ""
    /// What each reply holds besides its words (a draft, a list, something to say yes to), by message.
    @Published private(set) var pieces: [UUID: [ChatPiece]] = [:]
    /// The pictures the person sent, by message.
    @Published private(set) var photos: [UUID: [URL]] = [:]
    @Published private(set) var streamingPieces: [ChatPiece] = []
    /// The message in the thread that the next words answer. It waits over the message box.
    @Published var replying: MessageReply?
    /// What each of the person's messages answers.
    @Published private(set) var quotes: [UUID: MessageReply] = [:]
    /// The person's emoji on the agent's bubbles, by message and place.
    @Published private(set) var reactions: [UUID: [Int: MessageReaction]] = [:]
    /// An emoji that answers a question, for the moment it can still be undone.
    @Published private(set) var answering: ReactionSpot?
    @Published private(set) var ratings: [UUID: Bool] = [:]
    /// The message on its way, until the agent has answered.
    @Published private(set) var sent: Outgoing?
    @Published private(set) var takingBack = false
    /// Each message's id as the server has it: one written on the website may not be a UUID.
    private(set) var serverIDs: [UUID: String] = [:]
    /// When the agent last heard from the person: reactions after it are news.
    private var heardAt: Date?
    var reactionWrites: [ReactionSpot: UUID] = [:]
    private var answerWait: Task<Void, Never>?
    private var ratingsRead = false
    /// Lines the app itself put in the conversation (a message sent by voice, and what came of it). Not saved.
    private var localIDs: Set<UUID> = []

    #if DEBUG
    private var isPreview = false
    #endif
    private let note: Note?
    private var session: EveChatSession?
    private var generation = UUID()
    private var observation: Task<Void, Never>?
    private var lastFailedMessage: String?
    private var legacyPrimer: String?
    private var activeUser: UUID? { SupabaseManager.shared.currentUser?.id }
    private var activeWorkspace: UUID? { selectedAgent?.workspaceID ?? WorkspaceService.shared.workspaceId }
    private var toolIDs: [String: UUID] = [:]
    private var draftID = UUID()
    private var accepted = false
    @Published private(set) var needsReconnect = false

    init(note: Note? = nil) { self.note = note }

    func loadAgents() async {
        #if DEBUG
        if isPreview { return }
        #endif
        guard let workspace = WorkspaceService.shared.workspaceId, let owner = activeUser else { return }
        let stamp = generation
        isLoadingAgents = true
        agentLoadError = nil
        do {
            let result = try await EveChatAPI.shared.scoped(to: owner).json("/api/account/agent-work?light=1", method: "GET", workspaceID: workspace)
            let roster = result["roster"] as? [[String: Any]] ?? []
            var loaded = roster.compactMap { row -> iOSChatAgent? in
                guard let id = (row["id"] as? String).flatMap(UUID.init(uuidString:)),
                      let workspaceID = (row["workspace_id"] as? String).flatMap(UUID.init(uuidString:)), workspaceID == workspace,
                      let name = row["name"] as? String else { return nil }
                let fronts = row["fronts"] as? [String] ?? []
                let detail = row["speaks_for_agent"] as? String ?? row["role"] as? String ?? (fronts.isEmpty ? "Workspace agent" : fronts.joined(separator: ", "))
                return iOSChatAgent(id: id, name: name, detail: detail.capitalized, workspaceID: workspaceID, kind: .teammate)
            }
            // Recipes are selectable personas too; the server revalidates each
            // agentId at mint, and resolves teammate personas itself.
            let data = try await SupabaseManager.shared.client.from("recipe")
                .select("id,name,description,workspace_id,is_system")
                .eq("category", value: "agent")
                .or("workspace_id.eq.\(workspace.uuidString.lowercased()),is_system.eq.true")
                .order("name").execute().data
            let recipes = try JSONSerialization.jsonObject(with: data) as? [[String: Any]] ?? []
            loaded += recipes.compactMap { row in
                guard let id = (row["id"] as? String).flatMap(UUID.init(uuidString:)), let name = row["name"] as? String else { return nil }
                return iOSChatAgent(id: id, name: name, detail: row["description"] as? String ?? "Agent", workspaceID: workspace, kind: .persona)
            }
            guard generation == stamp, activeUser == owner, WorkspaceService.shared.workspaceId == workspace else { return }
            agents = loaded
            if let selectedAgent, let refreshed = loaded.first(where: { $0.id == selectedAgent.id }) { self.selectedAgent = refreshed }
        } catch {
            guard generation == stamp else { return }
            agentLoadError = "Couldn’t load your agents. \(error.localizedDescription)"
        }
        if generation == stamp { isLoadingAgents = false }
    }

    func selectAgent(_ agent: iOSChatAgent?) async {
        guard !isProcessing, !isLoadingThread else { return }
        startNewConversation()
        selectedAgent = agent
        #if DEBUG
        if isPreview { return }
        #endif
        guard let agent, agent.kind == .teammate, let owner = activeUser else { return }
        let stamp = generation
        isLoadingThread = true
        do {
            let thread = try await EveChatAPI.shared.scoped(to: owner).json("/api/account/chat/eve-session", body: ["action": "thread", "teammateId": agent.id.uuidString.lowercased()], workspaceID: agent.workspaceID)
            guard generation == stamp, let id = (thread["conversationId"] as? String).flatMap(UUID.init(uuidString:)) else { return }
            try await loadConversation(id, workspace: agent.workspaceID, stamp: stamp)
        } catch { if generation == stamp { lastError = error.localizedDescription } }
        if generation == stamp { isLoadingThread = false }
    }

    func startNewConversation() {
        generation = UUID()
        observation?.cancel()
        observation = nil
        session = nil
        currentSessionId = nil
        selectedAgent = nil
        messages = []
        pieces = [:]
        before = nil
        streamingPieces = []
        localIDs = []
        replying = nil
        quotes = [:]
        reactions = [:]
        answering = nil
        answerWait?.cancel()
        ratings = [:]
        ratingsRead = false
        sent = nil
        takingBack = false
        serverIDs = [:]
        heardAt = nil
        reactionWrites = [:]
        streamingContent = nil
        streamingToolCalls = []
        inputRequests = []
        isProcessing = false
        isLoadingThread = false
        isLoadingAgents = false
        lastError = nil
        lastFailedMessage = nil
        failed = nil
        unopened = nil
        legacyPrimer = nil
        userInput = ""
        draftID = UUID()
        accepted = false
        needsReconnect = false
    }

    func resetForAccountChange() {
        startNewConversation()
        agents = []
        chatSessions = []
        historyFailed = false
        agentLoadError = nil
    }

    /// The person's words, from any page or a call. Whatever reply is still being written stops first,
    /// and it returns once the agent has the words, not once it has answered.
    /// - Parameters:
    ///   - spoken: said out loud, so the answer is written to be heard.
    ///   - about: the page they are on.
    ///   - reply: the message the words answer.
    func say(_ words: String, spoken: Bool = false, about: String? = nil, files: [ChatFile] = [], reply: MessageReply? = nil) async throws {
        if isProcessing {
            stop()
            for _ in 0..<80 where isProcessing { try await Task.sleep(for: .milliseconds(100)) }
            guard !isProcessing else { throw AIBackendError.serverError("I’m still on the last thing. Try again in a moment.") }
        }
        // The conversation is on its way: the words wait for it rather than start another one.
        for _ in 0..<100 where isLoadingThread { try await Task.sleep(for: .milliseconds(100)) }
        if let question = inputRequests.first { return try await answer(question, words, spoken: spoken, files: files, reply: reply) }
        guard !isLoadingThread else { throw AIBackendError.serverError("One moment, your chat is still loading.") }
        guard !needsReconnect else { throw AIBackendError.serverError("The last answer was cut off. Press Try again first.") }
        userInput = words
        var failure: Error?
        var over = false
        Task {
            do { try await sendMessage(spoken: spoken, about: about, files: files, reply: reply) } catch { failure = error }
            over = true
        }
        while !over, !accepted { try await Task.sleep(for: .milliseconds(40)) }
        if let failure {
            userInput = ""
            // Already in the conversation: it stays there with "Try again", whole. Otherwise it goes back to its box.
            if failed == nil, !needsReconnect { throw failure }
        }
    }

    /// Words in answer to a question. Only a press says yes to something being done.
    private func answer(_ question: EveInputRequest, _ words: String, spoken: Bool, files: [ChatFile], reply: MessageReply?) async throws {
        guard files.isEmpty else { throw AIBackendError.serverError("Answer the question first. Then the file can go.") }
        var option: String?
        var text: String? = words
        if question.questions.isEmpty {
            if let pick = question.options.first(where: { spokenWords($0.label) == spokenWords(words) }) {
                let isNo = pick.isDestructive || ["cancel", "deny"].contains(pick.id)
                if spoken, !isNo, question.kind != "question" || question.options.contains(where: { ["cancel", "deny"].contains($0.id) }) {
                    throw AIBackendError.serverError("That one needs your press.")
                }
                option = pick.id
                text = nil
            }
        } else {
            // The way on is the option that isn't a no; what was chosen goes as words.
            option = question.goOn
            if question.questions.count == 1, let ask = question.questions[0]["question"] as? String { text = "\(ask): \(words)" }
        }
        if let reply, let said = text { text = said + "\n\n" + reply.note }
        let line = AgentMessage(threadId: currentSessionId ?? UUID(), role: .user, content: words)
        messages.append(line)
        if let reply { quotes[line.id] = reply; replying = nil }
        accepted = false
        var over = false
        Task { await respond(to: question, optionID: option, text: text); over = true }
        while !over, !accepted { try await Task.sleep(for: .milliseconds(40)) }
        if over, let problem = lastError, inputRequests.contains(where: { $0.id == question.id }) {
            messages.removeAll { $0.id == line.id }
            if quotes.removeValue(forKey: line.id) != nil { replying = reply }
            lastError = nil
            throw AIBackendError.serverError(problem)
        }
    }

    /// A line from the app itself.
    func addLocal(_ words: String, from role: AgentMessageRole) {
        let line = AgentMessage(threadId: currentSessionId ?? UUID(), role: role, content: words)
        localIDs.insert(line.id)
        messages.append(line)
    }

    /// The draft "send it" would mean now: the one in the agent's last answer, or in the one before when
    /// the last only read it out. Not while the agent writes or asks something, and never one further up.
    var waitingDraft: EmailDraftCard? {
        guard !isProcessing, inputRequests.isEmpty else { return nil }
        var said = messages.filter { !localIDs.contains($0.id) }[...]
        func draft(in message: AgentMessage?) -> EmailDraftCard? {
            guard let message, message.role == .assistant else { return nil }
            let all = pieces[message.id] ?? []
            let cards = all.compactMap { piece -> EmailDraftCard? in
                switch piece {
                // What the website has now, so what goes is what the card shows.
                case .card(.email(let draft)):
                    if let row = draft.rowID { WaitingDrafts.shared.held(row).confirmed == draft ? WaitingDrafts.shared.held(row).card : nil } else { draft.threadID.isEmpty ? nil : draft }
                case .card(.drafts(let refs)): WaitingDrafts.shared.meant(refs, all.said)
                default: nil
                }
            }
            // Two at once: which one can't be told.
            return cards.count == 1 ? cards[0] : nil
        }
        var found = draft(in: said.last)
        if found == nil, said.last?.role == .assistant, (pieces[said.last!.id] ?? []).allSatisfy({ if case .card = $0 { false } else { true } }) {
            said.removeLast()
            if let asked = said.popLast(), asked.role == .user, spokenWords(asked.content).contains("read") { found = draft(in: said.last) }
        }
        guard let found, CardActions.shared.state(of: found) == .waiting, DraftFacts.shared.of(found)?.gone != true,
              found.rowID.map({ WaitingDrafts.shared.held($0).gone }) != true else { return nil }
        return found
    }

    /// The last answer is a draft the agent changed, and it still waits.
    var justChanged: Bool {
        guard !isProcessing, let last = messages.last, last.role == .assistant else { return false }
        return (pieces[last.id] ?? []).contains { if case .card(.email(let draft)) = $0 { draft.was != nil && CardActions.shared.state(of: draft) == .waiting } else { false } }
    }

    /// A message that didn't get there, whole.
    struct Outgoing {
        let text: String; let spoken: Bool; let about: String?; let files: [ChatFile]; let reply: MessageReply?; let id: UUID
        /// An emoji that answers: the agent reads it, and the conversation doesn't show it.
        var emoji: [String: Any]?
        var news: [String] = []
        var heardBefore: Date?
        /// The server has it.
        var left = false
    }
    @Published private(set) var failed: Outgoing?

    /// - Parameter emoji: what is saved with an answer given by emoji. `words` are then the agent's line for it.
    func sendMessage(spoken: Bool = false, about: String? = nil, files: [ChatFile] = [], reply: MessageReply? = nil, emoji: [String: Any]? = nil, words: String? = nil) async throws {
        let text = (words ?? userInput).trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty, !isProcessing, !isLoadingThread, !needsReconnect, inputRequests.isEmpty else { return }
        guard let workspace = activeWorkspace, let owner = activeUser else { throw AIBackendError.notAuthenticated }
        let stamp = generation
        if session == nil {
            session = EveChatSession(conversationID: legacyPrimer == nil ? currentSessionId : nil, workspaceID: workspace,
                teammateID: selectedAgent?.kind == .teammate ? selectedAgent?.id : nil,
                agentID: selectedAgent?.kind == .persona ? selectedAgent?.id : nil, ownerID: owner)
        }
        guard let session else { return }
        isProcessing = true
        before = nil
        accepted = false
        lastError = nil
        if words == nil { userInput = "" }
        answerWait?.cancel()
        answering = nil
        let notes = reactionNotes()
        var missed: String?
        if let failed {
            // The same words again are the same message; other words come after ones the agent never got.
            if failed.text != text { draftID = UUID(); missed = failed.emoji == nil ? failed.text : nil }
            self.failed = nil
        }
        let news = AgentCall.shared.takeNews()
        let messageID = draftID
        let message = AgentMessage(id: messageID, threadId: currentSessionId ?? UUID(), role: .user, content: text)
        if emoji == nil, !messages.contains(where: { $0.id == messageID }) { messages.append(message) }
        if let reply { quotes[messageID] = reply; if replying == reply { replying = nil } }
        serverIDs[messageID] = messageID.uuidString.lowercased()
        var going = Outgoing(text: text, spoken: spoken, about: about, files: files, reply: reply, id: messageID, emoji: emoji, news: news, heardBefore: heardAt)
        sent = going
        heardAt = Date()
        let shown = files.filter { $0.mime.hasPrefix("image/") }.compactMap { URL(string: $0.url) }
        if !shown.isEmpty { photos[messageID] = shown }
        let attached = ProjectsService.shared.aiContextSelection
        var contextLines: [String] = []
        if let note { contextLines.append("The user is viewing capture \(note.id.uuidString.lowercased()): \(note.title)") }
        if !attached.selectedNoteIds.isEmpty { contextLines.append("Attached capture IDs: " + attached.selectedNoteIds.map { $0.uuidString.lowercased() }.joined(separator: ", ")) }
        if !attached.selectedProjectIds.isEmpty { contextLines.append("Attached project IDs: " + attached.selectedProjectIds.map { $0.uuidString.lowercased() }.joined(separator: ", ")) }
        if let about { contextLines.append(about) }
        // What was done with the agent's cards since it last heard from the person.
        if let missed { contextLines.append("Just before this the person also wrote, and it didn’t reach you: \(missed)") }
        contextLines += news.map { "Since your last message, in the app: \($0)" }
        var system: [String: Any] = ["conversationContext": contextLines.joined(separator: "\n")]
        if spoken { system["voiceMode"] = true }
        if !files.isEmpty { system["chatFiles"] = files.map(\.meta) }
        if let reply { system["replyTo"] = reply.json }
        if !notes.isEmpty { system["reactions"] = notes.map(\.json) }
        var context: [String: Any] = ["systemContext": system]
        let model = ClaudeConfiguration.shared.selectedModel
        if model != .auto { context["model"] = model.rawValue }
        do {
            try await observe(session.send(parts: [["type": "text", "text": text]] + files.map(\.part), messageID: messageID.uuidString.lowercased(), context: context, historyPrimer: legacyPrimer,
                                           notes: reply.map { [$0.note] } ?? [], metadata: emoji ?? reply.map { ["replyTo": $0.json] } ?? [:]), stamp: stamp)
            if generation == stamp { draftID = UUID(); legacyPrimer = nil; lastFailedMessage = nil }
        } catch {
            guard generation == stamp else { return }
            isProcessing = false
            // Undo stopped it: it has the rest in hand.
            if takingBack { return }
            sent = nil
            lastError = error.localizedDescription
            needsReconnect = accepted
            lastFailedMessage = accepted ? nil : text
            if !accepted {
                AgentCall.shared.putBack(news)
                heardAt = going.heardBefore
                going.news = []
                failed = going
                if userInput.isEmpty, emoji == nil { userInput = text }
            }
            throw error
        }
    }

    private func observe(_ stream: AsyncThrowingStream<EveChatEvent, Error>, stamp: UUID) async throws {
        for try await event in stream {
            guard generation == stamp else { return }
            switch event {
            case .conversation(let id):
                currentSessionId = id
                if let selectedAgent, selectedAgent.kind == .persona, let owner = activeUser {
                    UserDefaults.standard.set(selectedAgent.id.uuidString, forKey: "dial8.chat.persona.\(owner).\(id)")
                }
            case .accepted:
                accepted = true
                sent?.left = true
            case .warning(let warning): lastError = warning
            case .updated(let turn): if !takingBack { apply(turn) }
            case .finished(let turn) where takingBack:
                // Whatever it had begun goes with the message.
                _ = turn
                streamingPieces = []
                streamingToolCalls = []
                streamingContent = nil
                inputRequests = []
                before = nil
                isProcessing = false
                needsReconnect = false
                draftID = UUID()
            case .finished(let turn):
                apply(turn)
                sent = nil
                isProcessing = false
                needsReconnect = false
                accepted = false
                draftID = UUID()
                legacyPrimer = nil
                lastFailedMessage = nil
                if turn.requests.isEmpty {
                    if !turn.text.isEmpty {
                        let id = UUID(uuidString: turn.messageID) ?? UUID()
                        let reply = AgentMessage(id: id, threadId: currentSessionId ?? UUID(), role: .assistant, content: turn.text)
                        if let index = messages.firstIndex(where: { $0.id == id }) { messages[index] = reply }
                        else { messages.append(reply) }
                        serverIDs[id] = turn.messageID
                        pieces[id] = ChatPieces.from(turn.parts)
                        before?[id] = pieces[id]
                    } else {
                        let left = ChatPieces.from(turn.parts)
                        if !left.isEmpty {
                            let reply = AgentMessage(id: UUID(uuidString: turn.messageID) ?? UUID(), threadId: currentSessionId ?? UUID(), role: .assistant, content: "")
                            messages.append(reply)
                            pieces[reply.id] = left
                        }
                    }
                    settleDrafts()
                    streamingPieces = []
                    streamingToolCalls = []
                    streamingContent = nil
                }
            }
        }
    }

    /// The messages as they were before this answer began. Every part of it is read against them, so a
    /// changed draft still finds its old words after the old card is gone.
    private var before: [UUID: [ChatPiece]]?

    /// A draft the agent changed stands only where it was last written, from the moment the change comes in.
    private func settleDrafts(with coming: [ChatPiece]? = nil) {
        if before == nil { before = pieces }
        let all = ChatPieces.settled(messages.map { before?[$0.id] ?? pieces[$0.id] ?? [] } + [coming ?? []])
        for (message, now) in zip(messages, all) where pieces[message.id] != nil && pieces[message.id] != now { pieces[message.id] = now }
        if coming != nil { streamingPieces = all.last ?? [] } else { before = nil }
    }

    private func apply(_ turn: EveTurnProjection) {
        streamingContent = turn.text
        settleDrafts(with: ChatPieces.from(turn.parts, whole: false))
        inputRequests = turn.requests
        streamingToolCalls = turn.tools.map { tool in
            let id = toolIDs[tool.id] ?? UUID()
            toolIDs[tool.id] = id
            return StreamingToolCall(id: id, toolName: tool.name, input: tool.input, status: tool.failed ? .failed : tool.finished ? .completed : .executing, startedAt: Date())
        }
    }

    func respond(to request: EveInputRequest, optionID: String? = nil, text: String? = nil) async {
        guard let session, !isProcessing else { return }
        accepted = false
        var response: [String: Any] = ["requestId": request.id]
        if let optionID { response["optionId"] = optionID }
        if let text { response["text"] = text }
        let stamp = generation
        isProcessing = true
        lastError = nil
        do { try await observe(session.respond([response]), stamp: stamp) }
        catch { if stamp == generation { isProcessing = false; needsReconnect = accepted; lastError = error.localizedDescription } }
    }

    // MARK: - What `ChatActs` changes

    func setReaction(_ reaction: MessageReaction?, at spot: ReactionSpot) { reactions[spot.message, default: [:]][spot.place] = reaction }
    func setRating(_ good: Bool?, for message: UUID) { ratings[message] = good }
    var heardSince: Date? { heardAt }
    var ratingsKnown: Bool { ratingsRead }

    func setRatings(_ saved: [String: String]) {
        ratingsRead = true
        for (message, id) in serverIDs where ratings[message] == nil { if let rating = saved[id] { ratings[message] = rating == "up" } }
    }

    /// What the server has, with what was changed here and isn't there yet.
    private func keepReactions(over saved: [UUID: [Int: MessageReaction]], in conversation: UUID) {
        var all = saved
        for spot in reactionWrites.keys { all[spot.message, default: [:]][spot.place] = reactions[spot.message]?[spot.place] }
        for held in Outbox.shared.reactions(in: conversation) { all[held.message, default: [:]][held.place] = held.emoji.map { MessageReaction(emoji: $0, at: held.at) } }
        reactions = all
    }

    func waitToAnswer(_ spot: ReactionSpot, _ go: @escaping @MainActor () async -> Void) {
        answerWait?.cancel()
        answering = spot
        answerWait = Task {
            try? await Task.sleep(for: .seconds(MessageReaction.pause))
            guard !Task.isCancelled else { return }
            answering = nil
            // Its own send cancels what waits: it goes on outside of it.
            Task { await go() }
        }
    }

    func stopAnswering() { answerWait?.cancel(); answering = nil }

    /// A message that never left goes away.
    func forgetFailed() {
        guard let failed else { return }
        messages.removeAll { $0.id == failed.id }
        photos[failed.id] = nil
        quotes[failed.id] = nil
        self.failed = nil
        lastFailedMessage = nil
        lastError = nil
        userInput = ""
        draftID = UUID()
    }

    /// Stops the agent and lets go of what it began. False when it didn't stop in time.
    func dropTurn() async -> Bool {
        takingBack = true
        let stamp = generation
        try? await session?.discard()
        for _ in 0..<150 where isProcessing && generation == stamp { try? await Task.sleep(for: .milliseconds(100)) }
        guard generation == stamp, !isProcessing else { takingBack = false; return false }
        return true
    }

    func endTakingBack(_ message: Outgoing, gone: Bool) {
        takingBack = false
        sent = nil
        accepted = false
        lastError = nil
        needsReconnect = false
        guard gone else { return }
        messages.removeAll { $0.id == message.id }
        photos[message.id] = nil
        quotes[message.id] = nil
        // What went with it hasn't been heard after all.
        heardAt = message.heardBefore
        AgentCall.shared.putBack(message.news)
    }

    func stop() { Task { do { try await session?.stop() } catch { lastError = error.localizedDescription } } }
    func clearError() { lastError = nil }
    func retryLastMessage() {
        guard !isProcessing else { return }
        if needsReconnect, let session {
            let stamp = generation
            isProcessing = true
            lastError = nil
            Task {
                do { try await observe(session.reconnect(), stamp: stamp) }
                catch { if stamp == generation { isProcessing = false; lastError = error.localizedDescription } }
            }
            return
        }
        if let failed {
            if failed.emoji == nil { userInput = failed.text }
            Task {
                try? await sendMessage(spoken: failed.spoken, about: failed.about, files: failed.files, reply: failed.reply, emoji: failed.emoji, words: failed.emoji == nil ? nil : failed.text)
                userInput = ""
            }
        } else if let unopened { Task { await loadSession(unopened) } }
        else if let session {
            Task {
                do { try await session.retrySave(); lastError = nil }
                catch { lastError = error.localizedDescription }
            }
        }
    }

    /// Whether the list is this person's now. Before the space is known there is nothing to ask.
    @discardableResult
    func loadChatHistory() async -> Bool {
        guard let workspace = WorkspaceService.shared.workspaceId, let owner = activeUser else { return false }
        func here() -> Bool { WorkspaceService.shared.workspaceId == workspace && activeUser == owner }
        do {
            let data = try await SupabaseManager.shared.client.from("chat_conversations")
                .select("id,title,updated_at").eq("user_id", value: owner.uuidString.lowercased())
                .eq("workspace_id", value: workspace.uuidString.lowercased()).is("ai_team_member_id", value: nil)
                .order("updated_at", ascending: false).limit(100).execute().data
            let rows = try JSONSerialization.jsonObject(with: data) as? [[String: Any]] ?? []
            var history = rows.compactMap { row -> iOSChatHistoryItem? in
                guard let id = (row["id"] as? String).flatMap(UUID.init(uuidString:)) else { return nil }
                return iOSChatHistoryItem(id: id, title: row["title"] as? String, preview: nil, legacy: false, at: AppAPI.date(row["updated_at"] as? String))
            }
            // Keep old native chats accessible. They are primed into a fresh Eve
            // session on first continuation; the original rows remain intact.
            // Some newer deployments no longer expose the legacy tables. Their
            // absence must not hide the web history that loaded successfully.
            let old: [AgentThread] = (try? await SupabaseManager.shared.client.from("agent_threads").select()
                .eq("user_id", value: owner.uuidString.lowercased())
                .eq("entity_type", value: "general").order("last_message_at", ascending: false).limit(100).execute().value) ?? []
            history += old.map { iOSChatHistoryItem(id: $0.id, title: $0.title, preview: $0.preview, legacy: true, at: $0.lastMessageAt ?? $0.updatedAt) }
            guard here() else { return false }
            chatSessions = history
            historyFailed = false
            return true
        } catch {
            if here(), !Task.isCancelled { historyFailed = true }
            return false
        }
    }

    /// What was written while the app was away (the agent writes into this conversation by itself).
    /// The words on screen stay until the new ones are here.
    func catchUp() async {
        guard !isProcessing, !isLoadingThread, !needsReconnect, inputRequests.isEmpty, let id = currentSessionId,
              let workspace = WorkspaceService.shared.workspaceId else { return }
        let stamp = generation
        // Words said meanwhile wait for it, so it can't take their place.
        isLoadingThread = true
        try? await loadConversation(id, workspace: workspace, stamp: stamp)
        if generation == stamp { isLoadingThread = false }
    }

    /// A conversation that couldn't be opened, for "Try again".
    private(set) var unopened: UUID?
    /// The server says it isn't there any more, rather than that it couldn't be reached.
    private(set) var isGone = false

    /// While it is found out which conversation to open.
    func setOpening(_ on: Bool) { isLoadingThread = on }

    func loadSession(_ id: UUID) async {
        guard !isProcessing, let workspace = WorkspaceService.shared.workspaceId else { return }
        startNewConversation()
        isGone = false
        let stamp = generation
        isLoadingThread = true
        do { try await loadConversation(id, workspace: workspace, stamp: stamp) }
        catch {
            if generation == stamp {
                lastError = AppAPI.words(error)
                unopened = id
                if case AIBackendError.serverError = error { isGone = true }
            }
        }
        if generation == stamp { isLoadingThread = false }
    }

    private func loadConversation(_ id: UUID, workspace: UUID, stamp: UUID) async throws {
        guard let owner = activeUser else { throw AIBackendError.notAuthenticated }
        let data = try await SupabaseManager.shared.client.from("chat_conversations").select("id,ai_team_member_id,eve_session_id")
            .eq("id", value: id.uuidString.lowercased()).eq("user_id", value: owner.uuidString.lowercased())
            .eq("workspace_id", value: workspace.uuidString.lowercased()).execute().data
        let rows = try JSONSerialization.jsonObject(with: data) as? [[String: Any]] ?? []
        guard generation == stamp else { return }
        if let row = rows.first {
            if let teammate = (row["ai_team_member_id"] as? String).flatMap(UUID.init(uuidString:)) {
                if agents.isEmpty { await loadAgents() }
                guard generation == stamp else { return }
                guard let agent = agents.first(where: { $0.id == teammate && $0.kind == .teammate }) else { throw AIBackendError.serverError("This agent is no longer available in this workspace.") }
                selectedAgent = agent
            }
            let messagesData = try await SupabaseManager.shared.client.from("chat_messages").select("id,role,ui_message,created_at")
                .eq("conversation_id", value: id.uuidString.lowercased()).eq("user_id", value: owner.uuidString.lowercased())
                .eq("workspace_id", value: workspace.uuidString.lowercased()).order("created_at", ascending: false).limit(200).execute().data
            let messageRows = try JSONSerialization.jsonObject(with: messagesData) as? [[String: Any]] ?? []
            guard generation == stamp else { return }
            var cards: [UUID: [ChatPiece]] = [:]
            var pictures: [UUID: [URL]] = [:]
            var names: [UUID: String] = [:], answers: [UUID: MessageReply] = [:], emoji: [UUID: [Int: MessageReaction]] = [:]
            var heard: Date?
            // The person's last words as the agent got them, shown or not.
            var lastSaid: String?
            messages = messageRows.reversed().compactMap { row in
                guard let role = (row["role"] as? String).flatMap(AgentMessageRole.init(rawValue:)), let ui = row["ui_message"] as? [String: Any] else { return nil }
                let text = (ui["parts"] as? [[String: Any]] ?? []).filter { $0["type"] as? String == "text" }.compactMap { $0["text"] as? String }.joined(separator: "\n\n")
                let messageID = (ui["id"] as? String).flatMap(UUID.init(uuidString:)) ?? (row["id"] as? String).flatMap(UUID.init(uuidString:)) ?? UUID()
                let metadata = ui["metadata"] as? [String: Any]
                // Taken back: it was never said.
                if metadata?["takenBack"] != nil { return nil }
                names[messageID] = ui["id"] as? String
                lastSaid = role == .user ? text : nil
                if role == .user {
                    heard = AppAPI.date(row["created_at"] as? String) ?? heard
                    // An emoji that answered: it is on its bubble already.
                    if metadata?["kind"] as? String == "reaction" { return nil }
                    answers[messageID] = MessageReply(metadata?["replyTo"])
                    let shown = (ui["parts"] as? [[String: Any]] ?? []).filter { $0["type"] as? String == "file" && ($0["mediaType"] as? String)?.hasPrefix("image/") == true }
                        .compactMap { ($0["url"] as? String).flatMap(URL.init(string:)) }
                    if !shown.isEmpty { pictures[messageID] = shown }
                }
                if role == .assistant { emoji[messageID] = MessageReaction.read(metadata) }
                if role == .assistant { cards[messageID] = ChatPieces.from(ui["parts"] as? [[String: Any]] ?? []) }
                return AgentMessage(id: messageID, threadId: id, role: role, content: text, timestamp: AppAPI.date(row["created_at"] as? String) ?? Date())
            }
            pieces = cards
            before = nil
            settleDrafts()
            photos = pictures
            quotes = answers
            serverIDs = names
            heardAt = heard
            keepReactions(over: emoji, in: id)
            currentSessionId = id
            if selectedAgent == nil, let personaID = UserDefaults.standard.string(forKey: "dial8.chat.persona.\(owner).\(id)").flatMap(UUID.init(uuidString:)) {
                if agents.isEmpty { await loadAgents() }
                guard generation == stamp else { return }
                selectedAgent = agents.first { $0.id == personaID && $0.kind == .persona }
            }
            session = EveChatSession(conversationID: id, workspaceID: workspace, teammateID: selectedAgent?.kind == .teammate ? selectedAgent?.id : nil,
                                     agentID: selectedAgent?.kind == .persona ? selectedAgent?.id : nil, ownerID: owner)
            if let eveID = row["eve_session_id"] as? String, let session {
                let restored = try await session.restore(sessionID: eveID)
                guard generation == stamp else { return }
                // A just-completed stream can beat the web persistence write.
                // Show its authoritative reply when the loaded transcript still
                // ends at that exact user message, without duplicating a saved one.
                if !restored.running, restored.turn.requests.isEmpty,
                   let lastSaid, !lastSaid.isEmpty,
                   // After its words come the lines only the agent reads.
                   restored.turn.userText?.contains(lastSaid) == true, !restored.turn.text.isEmpty {
                    messages.append(AgentMessage(threadId: id, role: .assistant, content: restored.turn.text))
                }
                if restored.running || !restored.turn.requests.isEmpty {
                    apply(restored.turn)
                    if restored.running {
                        isProcessing = true
                        observation = Task {
                            do { try await observe(session.reconnect(), stamp: stamp) }
                            catch { if generation == stamp { isProcessing = false; needsReconnect = true; lastError = error.localizedDescription } }
                        }
                    }
                }
            }
        } else {
            let threads: [AgentThread] = try await SupabaseManager.shared.client.from("agent_threads").select()
                .eq("id", value: id.uuidString.lowercased()).eq("user_id", value: owner.uuidString.lowercased()).execute().value
            guard !threads.isEmpty else { throw AIBackendError.serverError("This conversation is no longer available.") }
            let old: [AgentMessage] = try await SupabaseManager.shared.client.from("agent_messages").select()
                .eq("thread_id", value: id.uuidString.lowercased()).order("timestamp").execute().value
            guard generation == stamp else { return }
            messages = old
            currentSessionId = id
            legacyPrimer = "Conversation so far (historical context):\n" + String(old.suffix(40).map { "\($0.role.rawValue): \($0.content)" }.joined(separator: "\n").suffix(24000))
        }
    }
}

#if DEBUG
extension iOSEveChatViewModel {
    func setPreview(state page: String) {
        isLoadingThread = page == "PhChatLoading"
        chatSessions = page == "PhChatsNone" ? [] : [("Valentine’s week, day by day", -1), ("The spring page", -1), ("Valentine’s Day ordering", -3), ("Is the website doing anything?", -8)].map {
            iOSChatHistoryItem(id: UUID(), title: $0, preview: nil, legacy: false, at: Date().addingTimeInterval(Double($1) * 86_400))
        }
        if page == "PhChatFail" { lastError = "The connection dropped on the way." }
        if page == "PhChatAsk", let request = EveInputRequest(["requestId": "r1", "prompt": "Which one?", "action": ["toolName": "ask_user", "input": ["questions": [[
            "question": "Both pages are ready to change. Which one should go first?",
            "options": [["label": "The shop page", "description": "312 people saw it in December"], ["label": "The weddings page", "description": "Nora found you there"], ["label": "You pick"]],
        ]]]]]) { inputRequests = [request] }
    }

    func setPreview(_ lines: [(AgentMessageRole, [ChatPiece])]) {
        isPreview = true
        messages = []
        pieces = [:]
        for (role, parts) in lines {
            let words = parts.compactMap { if case .text(let text) = $0 { text } else { nil } }.joined(separator: "\n\n")
            let line = AgentMessage(threadId: UUID(), role: role, content: words)
            messages.append(line)
            pieces[line.id] = parts
        }
        settleDrafts()
    }

    /// The conversation of the pages about reacting, replying and Undo, at one of its moments.
    func setPreview(acts page: String) {
        let conversation = UUID()
        currentSessionId = conversation
        for message in messages { serverIDs[message.id] = message.id.uuidString.lowercased() }
        let answers = messages.filter { $0.role == .assistant }, mine = messages.filter { $0.role == .user }
        guard let sales = answers.first, let peonies = answers.dropFirst().first, let last = mine.last else { return }
        let quote = MessageReply(messageId: serverIDs[sales.id]!, quote: sales.content, part: false)!
        func react(_ message: UUID, _ emoji: String) { reactions[message, default: [:]][0] = MessageReaction(emoji: emoji, at: Date()) }
        func under(_ reply: MessageReply?) { quotes[last.id] = reply }
        func going() -> Outgoing { Outgoing(text: last.content, spoken: false, about: nil, files: [], reply: quote, id: last.id) }
        switch page {
        case "PhActReact":
            react(sales.id, "❤️")
            react(peonies.id, "👍")
            waitToAnswer(.init(message: peonies.id, place: 0)) { try? await Task.sleep(for: .seconds(600)) }
        case "PhActReply": replying = quote
        case "PhActSent", "PhActMine": under(quote); sent = going(); isProcessing = true
        case "PhActBack": replying = quote
        case "PhActJump": under(quote)
        case "PhActWrong": ratings[peonies.id] = false
        case "PhActOff":
            react(sales.id, "❤️")
            Outbox.shared.hold(.init(conversation: conversation, message: sales.id, serverID: serverIDs[sales.id]!, place: 0, emoji: "❤️"))
            Outbox.shared.hold("How many tulips do we have left?", context: nil, reply: quote)
        case "PhActFail":
            under(quote)
            failed = going()
            lastError = "The connection dropped on the way."
        default: break
        }
    }
}
#endif
