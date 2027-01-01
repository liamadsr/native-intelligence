import Foundation

/// A bubble of one of the agent's messages, by the place the website counts.
struct ReactionSpot: Hashable { let message: UUID; let place: Int }

/// Reacting, rating and taking back in the conversation. What each means is decided in `Core/Models/ChatActs`.
extension iOSEveChatViewModel {
    var agentName: String { selectedAgent?.name ?? NeedsYou.shared.agentName ?? OwnAgent.shared.name }

    // MARK: React

    /// The website's bubbles of a message.
    private func bubbles(of message: UUID) -> [String] {
        texts(of: message).flatMap(ReplySplit.bubbles)
    }

    private func texts(of message: UUID) -> [String] {
        guard let all = pieces[message], !all.isEmpty else { return messages.first { $0.id == message }.map { [$0.content] } ?? [] }
        return all.compactMap { if case .text(let text) = $0 { text } else { nil } }
    }

    /// What the phone draws for each piece of an answer's words.
    func drawn(_ message: AgentMessage, asked: String? = nil) -> [[AnswerBubble]] { AnswerBubble.of(texts(of: message.id), asked: asked) }

    /// - Parameter alone: whether the bubble is all of the message.
    func reply(to bubble: AnswerBubble, of message: AgentMessage, alone: Bool) -> MessageReply? {
        serverIDs[message.id].flatMap { MessageReply(messageId: $0, quote: MessageReply.plain(bubble.words), part: !alone) }
    }

    /// The emoji on what the phone draws as one bubble: the newest, where the website has two there.
    func reaction(on bubble: AnswerBubble, of message: UUID) -> (place: Int, reaction: MessageReaction)? {
        bubble.places.compactMap { place in reactions[message]?[place].map { (place, $0) } }.max { $0.1.at < $1.1.at }
    }

    func canReact(to message: UUID) -> Bool { serverIDs[message] != nil && currentSessionId != nil }

    /// Puts an emoji on a bubble, or takes it off with nil. It shows at once.
    func react(_ spot: ReactionSpot, _ emoji: String?) {
        guard let conversation = currentSessionId, let id = serverIDs[spot.message] else { return }
        let old = reactions[spot.message]?[spot.place]
        show(spot, emoji.map { MessageReaction(emoji: $0, at: Date()) })
        if answering == spot { stopAnswering() }
        guard Signal.shared.online else {
            return Outbox.shared.hold(.init(conversation: conversation, message: spot.message, serverID: id, place: spot.place, emoji: emoji))
        }
        Outbox.shared.drop(spot)
        let write = UUID()
        reactionWrites[spot] = write
        Task {
            do {
                try await Self.saveReaction(conversation: conversation, serverID: id, place: spot.place, emoji: emoji) { self.reactionWrites[spot] == write }
                if reactionWrites[spot] == write { reactionWrites[spot] = nil }
            } catch {
                guard reactionWrites[spot] == write, currentSessionId == conversation else { return }
                reactionWrites[spot] = nil
                reactionFailed(spot, back: old)
            }
        }
        if emoji != nil { answer(with: spot) }
    }

    /// It comes off, and says so.
    func reactionFailed(_ spot: ReactionSpot, back old: MessageReaction? = nil) {
        show(spot, old)
        if answering == spot { stopAnswering() }
        Toasts.shared.show("Your reaction didn’t save. Try again in a moment.")
    }

    private func show(_ spot: ReactionSpot, _ reaction: MessageReaction?) { setReaction(reaction, at: spot) }

    /// - Parameter wanted: false once another emoji took its place.
    static func saveReaction(conversation: UUID, serverID: String, place: Int, emoji: String?, in space: UUID? = nil, wanted: () -> Bool = { true }) async throws {
        for wait in MessageReaction.retries + [nil as TimeInterval?] {
            guard wanted() else { return }
            do {
                let _: AppAPI.Done = try await AppAPI.call("POST", "/api/account/chat/reactions", body: [
                    "conversationId": conversation.uuidString.lowercased(), "messageId": serverID, "bubble": place,
                    "rule": MessageReaction.rule, "emoji": emoji ?? NSNull(),
                ], in: space)
                return
            } catch let error as EveHTTPError where error.status == 404 && wait != nil {
                // The answer isn't saved yet: it is a moment after it was written.
                try await Task.sleep(for: .seconds(wait!))
            }
        }
    }

    /// A yes or a no to the question at the end, or "I don't follow": the agent goes on from it, after a moment to undo.
    func answer(with spot: ReactionSpot) {
        guard let emoji = reactions[spot.message]?[spot.place]?.emoji, goesOn(emoji, at: spot), !isProcessing, inputRequests.isEmpty else { return }
        waitToAnswer(spot) { [weak self] in
            guard let self, self.reactions[spot.message]?[spot.place]?.emoji == emoji, self.goesOn(emoji, at: spot),
                  !self.isProcessing, !self.isLoadingThread, !self.needsReconnect, self.inputRequests.isEmpty, Signal.shared.online, let id = self.serverIDs[spot.message] else { return }
            let words = self.bubbles(of: spot.message)[spot.place]
            let excerpt = MessageReaction.oneLine(words)
            let about: [String: Any] = ["kind": "reaction", "reaction": ["emoji": emoji, "messageId": id, "bubble": spot.place, "excerpt": excerpt]]
            try? await self.sendMessage(emoji: about, words: MessageReaction.words(emoji, excerpt: excerpt, asked: MessageReaction.asks(words)))
        }
    }

    private func goesOn(_ emoji: String, at spot: ReactionSpot) -> Bool {
        let all = bubbles(of: spot.message)
        guard all.indices.contains(spot.place) else { return false }
        return MessageReaction.answers(emoji, newest: messages.last?.id == spot.message && spot.place == all.count - 1, asked: MessageReaction.asks(all[spot.place]))
    }

    /// The reactions the agent hasn't heard of yet, for the words about to go.
    func reactionNotes() -> [MessageReaction.Note] {
        MessageReaction.notes(messages.filter { $0.role == .assistant && reactions[$0.id]?.isEmpty == false }.map { (bubbles(of: $0.id), reactions[$0.id] ?? [:]) }, since: heardSince)
    }

    // MARK: Rate

    func loadRatings() async {
        struct Answer: Decodable { let ratings: [String: String] }
        guard !ratingsKnown, let conversation = currentSessionId,
              let data = try? await AppAPI.data("GET", "/api/account/chat/feedback", query: ["conversationId": conversation.uuidString.lowercased()]),
              // The ids in it are kept letter for letter.
              let answer = try? JSONDecoder().decode(Answer.self, from: data), currentSessionId == conversation else { return }
        setRatings(answer.ratings)
    }

    /// - Parameter good: nil takes the rating off.
    func rate(_ message: UUID, good: Bool?, why: String? = nil) {
        guard let conversation = currentSessionId, let id = serverIDs[message] else { return }
        let old = ratings[message]
        setRating(good, for: message)
        var body: [String: Any] = ["conversationId": conversation.uuidString.lowercased(), "messageId": id, "rating": good.map { $0 ? "up" : "down" } ?? NSNull()]
        if let why { body["reason"] = String(why.prefix(500)) }
        Task {
            do { let _: AppAPI.Done = try await AppAPI.call("POST", "/api/account/chat/feedback", body: body) }
            catch {
                guard currentSessionId == conversation else { return }
                setRating(old, for: message)
                Toasts.shared.show((error as? EveHTTPError)?.code == "LOCKED" ? AppAPI.words(error) : "That didn’t save. Try again in a moment.")
            }
        }
    }

    // MARK: Undo

    /// The message that can be taken back now: one that never left, or the last one until the agent begins.
    var undoable: UUID? {
        if let failed { return failed.emoji == nil ? failed.id : nil }
        guard isProcessing, !takingBack, TakeBackServer.shared.isThere, let sent, sent.emoji == nil, !sent.spoken, inputRequests.isEmpty,
              TakeBack.isOpen(words: streamingContent, tools: streamingToolCalls.map(\.toolName)) else { return nil }
        return sent.id
    }

    /// Takes the last message back: the agent stops, the message leaves the conversation, and its words, files and
    /// quote go back to the message box.
    func takeBack() async {
        guard undoable != nil, let message = failed ?? sent else { return }
        if failed != nil {
            forgetFailed()
        } else {
            guard await dropTurn() else {
                await catchUp()
                return Toasts.shared.show("I couldn’t stop it in time. Your message stays.")
            }
            // One that hadn't left yet may have been saved all the same.
            let left = self.sent?.left == true
            do { try await markTakenBack(message.id, waiting: left) }
            catch let error as EveHTTPError where error.status == 404 && !left {
                // The message box lets go of its words first.
                try? await Task.sleep(for: .milliseconds(150))
            } catch {
                    endTakingBack(message, gone: false)
                    await catchUp()
                    return Toasts.shared.show((error as? EveHTTPError)?.code == "ANSWERED" ? "\(agentName) had already answered." : "I couldn’t take it back. \(AppAPI.words(error))")
            }
            endTakingBack(message, gone: true)
            // The agent may have read it before it stopped.
            if left { AgentCall.shared.note("The person took back the message “\(message.text.prefix(200))”. Leave it out.") }
            Toasts.shared.show("Taken back. \(agentName) stopped.")
        }
        replying = message.reply
        ChatTray.shared.putBack(message.files)
        if message.text != ChatFile.wordless(message.files.count) { AskDrafts.shared.returned = .init(words: message.text, chat: ObjectIdentifier(self)) }
    }

    private func markTakenBack(_ id: UUID, waiting: Bool) async throws {
        guard let conversation = currentSessionId else { return }
        for wait in (waiting ? MessageReaction.retries : []) + [nil as TimeInterval?] {
            do {
                let _: AppAPI.Done = try await AppAPI.call("POST", "/api/account/chat/take-back", body: [
                    "conversationId": conversation.uuidString.lowercased(), "messageId": serverIDs[id] ?? id.uuidString.lowercased(),
                ])
                return
            } catch let error as EveHTTPError where error.status == 404 && wait != nil { try await Task.sleep(for: .seconds(wait!)) }
        }
    }
}

/// Whether the server can take a message back. An older one can't, and then Undo is only offered for what never left.
@MainActor
final class TakeBackServer: ObservableObject {
    static let shared = TakeBackServer()
    @Published private(set) var isThere = false
    private var asking = false
    private init() {}

    func look() async {
        guard !isThere, !asking else { return }
        #if DEBUG
        if PreviewServer.on { isThere = true; return }
        #endif
        asking = true
        defer { asking = false }
        // It only takes a POST: a server that has it says so, one that doesn't finds no such page.
        do { _ = try await AppAPI.data("GET", "/api/account/chat/take-back") }
        catch let error as EveHTTPError { isThere = error.status == 405 }
        catch {}
    }
}
