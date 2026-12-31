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

/// Words written with no signal. They go, in order, when it is back.
@MainActor
final class Outbox: ObservableObject {
    static let shared = Outbox()
    @Published private(set) var waiting: [AskAnywhere.Question] = []
    private var going = false
    private init() {}

    func hold(_ words: String, context: String?) { waiting.append(AskAnywhere.Question(words: words, context: context)) }

    func go() async {
        guard !going else { return }
        going = true
        defer { going = false }
        while let next = waiting.first, Signal.shared.online {
            let chat = ChatSessionStore.shared.general
            // One at a time: the next words wait for the answer, rather than cutting it off.
            while chat.isProcessing { try? await Task.sleep(for: .milliseconds(500)) }
            do {
                try await chat.say(next.words, about: next.context)
                waiting.removeAll { $0.id == next.id }
            } catch { return Toasts.shared.show(AppAPI.words(error)) }
        }
    }
}
