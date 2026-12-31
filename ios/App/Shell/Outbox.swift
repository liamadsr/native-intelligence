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
    }

    @Published private var waiting: [Waiting] = Outbox.load() { didSet { UserDefaults.standard.set(try? JSONEncoder().encode(waiting), forKey: Self.key) } }
    private var going = false
    private static let key = "ni.outbox"
    private init() {}

    private static func load() -> [Waiting] {
        #if DEBUG
        if PreviewServer.on { return [] }
        #endif
        return UserDefaults.standard.data(forKey: key).flatMap { try? JSONDecoder().decode([Waiting].self, from: $0) } ?? []
    }

    /// The ones of this person in this space.
    var mine: [Waiting] { waiting.filter { $0.person == SupabaseManager.shared.currentUser?.id && $0.space == AppAPI.workspace } }

    func hold(_ words: String, context: String?) {
        waiting.append(Waiting(words: words, context: context, person: SupabaseManager.shared.currentUser?.id, space: AppAPI.workspace))
    }

    func forget() { waiting = [] }

    func go() async {
        guard !going, !mine.isEmpty else { return }
        going = true
        defer { going = false }
        // The conversation they belong in, when it couldn't be opened without a signal.
        ChatSessionStore.shared.prewarm()
        try? await Task.sleep(for: .milliseconds(300))
        while let next = mine.first, Signal.shared.online {
            let chat = ChatSessionStore.shared.general
            // One at a time: the next words wait for the answer, rather than cutting it off.
            while chat.isProcessing || chat.isLoadingThread { try? await Task.sleep(for: .milliseconds(500)) }
            guard mine.first?.id == next.id, chat.unopened == nil else { return }
            do {
                try await chat.say(next.words, about: next.context)
                waiting.removeAll { $0.id == next.id }
                // It didn't get there: it stands in the conversation with "Try again", and the rest wait.
                if chat.lastError != nil, !chat.isProcessing { return }
            } catch { return Toasts.shared.show(AppAPI.words(error)) }
        }
    }
}
