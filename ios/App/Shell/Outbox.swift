import Foundation
import Network

/// Whether the phone has a connection.
@MainActor
final class Signal: ObservableObject {
    static let shared = Signal()
    @Published private(set) var online = true
    private let monitor = NWPathMonitor()
    #if DEBUG
    private var preview = false
    func setPreview(online: Bool) { preview = true; self.online = online }
    #endif

    private init() {
        monitor.pathUpdateHandler = { path in
            let online = path.status != .unsatisfied
            Task { @MainActor in
                #if DEBUG
                guard !Signal.shared.preview else { return }
                #endif
                guard online != Signal.shared.online else { return }
                Signal.shared.online = online
                if online { await Outbox.shared.go() }
            }
        }
        monitor.start(queue: DispatchQueue(label: "ni.signal"))
    }
}

/// Words written with no signal. They go, in order, when it is back, and only into the space and as
/// the person they were written in. They are kept on the phone, so closing the app doesn't lose them.
@MainActor
final class Outbox: ObservableObject {
    static let shared = Outbox()

    struct Waiting: Codable, Identifiable {
        var id = UUID()
        let words: String
        let context: String?
        let person: UUID?
        let space: UUID?
        /// The message they answer.
        var reply: MessageReply?
    }

    /// An emoji put on, or taken off, with no signal.
    struct Reaction: Codable {
        let conversation: UUID
        let message: UUID
        let serverID: String
        let place: Int
        let emoji: String?
        var at = Date()
        var person: UUID?
        var space: UUID?
        var spot: ReactionSpot { ReactionSpot(message: message, place: place) }
    }

    @Published private var reactions: [Reaction] = Outbox.loadReactions() { didSet { UserDefaults.standard.set(try? JSONEncoder().encode(reactions), forKey: Self.reactionsKey) } }
    @Published private var waiting: [Waiting] = Outbox.load() { didSet { UserDefaults.standard.set(try? JSONEncoder().encode(waiting), forKey: Self.key) } }
    private var going = false
    private static let key = "ni.outbox"
    private static let reactionsKey = "ni.outbox.reactions"
    private init() {}

    private static func loadReactions() -> [Reaction] {
        #if DEBUG
        if PreviewServer.on { return [] }
        #endif
        return UserDefaults.standard.data(forKey: reactionsKey).flatMap { try? JSONDecoder().decode([Reaction].self, from: $0) } ?? []
    }

    private static func load() -> [Waiting] {
        #if DEBUG
        if PreviewServer.on { return [] }
        #endif
        return UserDefaults.standard.data(forKey: key).flatMap { try? JSONDecoder().decode([Waiting].self, from: $0) } ?? []
    }

    /// The ones of this person in this space.
    var mine: [Waiting] { waiting.filter { $0.person == SupabaseManager.shared.currentUser?.id && $0.space == AppAPI.workspace } }

    private var myReactions: [Reaction] { reactions.filter { $0.person == SupabaseManager.shared.currentUser?.id && $0.space == AppAPI.workspace } }
    func reactions(in conversation: UUID) -> [Reaction] { myReactions.filter { $0.conversation == conversation } }
    func holds(_ spot: ReactionSpot) -> Bool { reactions.contains { $0.spot == spot } }
    var hasReactions: Bool { myReactions.contains { $0.emoji != nil } }

    func hold(_ words: String, context: String?, reply: MessageReply? = nil) {
        waiting.append(Waiting(words: words, context: context, person: SupabaseManager.shared.currentUser?.id, space: AppAPI.workspace, reply: reply))
    }

    func hold(_ reaction: Reaction) {
        var mine = reaction
        mine.person = SupabaseManager.shared.currentUser?.id
        mine.space = AppAPI.workspace
        reactions.removeAll { $0.spot == mine.spot }
        reactions.append(mine)
    }

    func drop(_ spot: ReactionSpot) { if holds(spot) { reactions.removeAll { $0.spot == spot } } }

    /// Undo: the words never left. They go back to the box.
    func takeBack(_ id: UUID) {
        guard let held = waiting.first(where: { $0.id == id }), id != sending else { return }
        waiting.removeAll { $0.id == id }
        let chat = ChatSessionStore.shared.general
        chat.replying = held.reply
        AskDrafts.shared.returned = .init(words: held.words, chat: ObjectIdentifier(chat))
    }

    func forget() { waiting = []; reactions = [] }
    /// The one on its way now.
    private(set) var sending: UUID?

    /// The emoji first, so the agent knows of them when it reads the words.
    private func sendReactions() async -> Bool {
        let chat = ChatSessionStore.shared.general
        var last: ReactionSpot?
        while let next = myReactions.first, Signal.shared.online {
            do {
                try await iOSEveChatViewModel.saveReaction(conversation: next.conversation, serverID: next.serverID, place: next.place, emoji: next.emoji, in: next.space)
                last = next.emoji == nil ? nil : next.spot
            } catch is URLError { return false }
            catch {
                if chat.currentSessionId == next.conversation { chat.reactionFailed(next.spot) }
            }
            // Another one may have taken its place meanwhile.
            reactions.removeAll { $0.spot == next.spot && $0.at == next.at }
        }
        if mine.isEmpty, let last {
            while chat.isProcessing || chat.isLoadingThread { try? await Task.sleep(for: .milliseconds(500)) }
            chat.answer(with: last)
        }
        return true
    }

    func go() async {
        guard !going, !mine.isEmpty || !myReactions.isEmpty else { return }
        going = true
        defer { going = false }
        // The conversation they belong in, when it couldn't be opened without a signal.
        ChatSessionStore.shared.prewarm()
        try? await Task.sleep(for: .milliseconds(300))
        guard await sendReactions() else { return }
        while let next = mine.first, Signal.shared.online {
            let chat = ChatSessionStore.shared.general
            // One at a time: the next words wait for the answer, rather than cutting it off.
            while chat.isProcessing || chat.isLoadingThread { try? await Task.sleep(for: .milliseconds(500)) }
            guard mine.first?.id == next.id, chat.unopened == nil else { return }
            sending = next.id
            defer { sending = nil }
            do {
                try await chat.say(next.words, about: next.context, reply: next.reply)
                waiting.removeAll { $0.id == next.id }
                // It didn't get there: it stands in the conversation with "Try again", and the rest wait.
                if chat.lastError != nil, !chat.isProcessing { return }
            } catch { return Toasts.shared.show(AppAPI.words(error)) }
        }
    }
}
