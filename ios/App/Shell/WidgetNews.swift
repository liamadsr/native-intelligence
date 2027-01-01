import Combine
import SwiftUI
import WidgetKit

/// Saves what the widget shows each time the app reads it, and gives the widget its own key, so it can read by itself
/// while the app is closed.
@MainActor
final class WidgetNews {
    static let shared = WidgetNews()

    private var watching: Set<AnyCancellable> = []
    private var shown: WidgetDay?
    private var asking = false
    private var drawing = false
    /// Read once since the app started.
    private var hasRead = false
    private var todosAt: Date?
    /// Goes up when the person or the space changes: what was on its way then is thrown away.
    private var round = 0

    private init() {}

    // MARK: - While somebody is signed in

    /// Runs as long as the signed-in app is up, from when the space is known.
    func keep() async {
        #if DEBUG
        if PreviewServer.on, PreviewServer.value("-previewWidget") == nil { return }
        #endif
        if WidgetStore.signedIn != true {
            // Whatever was left of somebody else, or of an earlier copy of the app.
            if let left = WidgetStore.access { Task { await WidgetServer.revoke(left) } }
            WidgetStore.forgetPerson()
            WidgetStore.signedIn = true
        }
        if watching.isEmpty { watch() }
        var minutes = 0
        while !Task.isCancelled {
            if minutes % 5 == 0 { await read() }
            beat()
            // What was drawn ahead ends three minutes after the last word that it runs.
            if WidgetStore.recording?.paused == nil, WidgetStore.recording != nil { reload() }
            minutes += 1
            try? await Task.sleep(for: .seconds(60))
        }
    }

    private func watch() {
        let news: [AnyPublisher<Void, Never>] = [
            NeedsYou.shared.objectWillChange.map { _ in }.eraseToAnyPublisher(), MyTodos.shared.objectWillChange.map { _ in }.eraseToAnyPublisher(),
            CalendarStore.shared.objectWillChange.map { _ in }.eraseToAnyPublisher(), OwnAgent.shared.objectWillChange.map { _ in }.eraseToAnyPublisher(),
        ]
        Publishers.MergeMany(news).debounce(for: .seconds(1), scheduler: DispatchQueue.main).sink { [weak self] in self?.save() }.store(in: &watching)
        MyTodos.shared.$all.dropFirst().sink { [weak self] _ in self?.todosAt = .now }.store(in: &watching)
        // The color and hat come a moment after the space, and can be changed.
        OwnAgent.shared.$look.map { _ in }.merge(with: OwnAgent.shared.$known.map { _ in }).debounce(for: .seconds(1), scheduler: DispatchQueue.main)
            .sink { [weak self] in Task { await self?.draw() } }.store(in: &watching)
        iOSRecordingService.shared.$state.removeDuplicates().receive(on: DispatchQueue.main).sink { [weak self] _ in self?.recording() }.store(in: &watching)
        NotificationCenter.default.publisher(for: UIApplication.didBecomeActiveNotification).sink { [weak self] _ in Task { await self?.read() } }.store(in: &watching)
        NotificationCenter.default.publisher(for: UIApplication.didEnterBackgroundNotification).sink { [weak self] _ in
            // The last look at it stays on the Home Screen.
            self?.save(leaving: true)
        }.store(in: &watching)
    }

    /// The to-dos and today's events are read by their own pages only: for the widget, once each time the app starts,
    /// so one that is added later has them, and then where there is one.
    private func read() async {
        let space = AppAPI.workspace
        guard space != nil, UIApplication.shared.applicationState == .active else { return }
        await ask()
        let first = !hasRead
        hasRead = true
        let widget = await hasWidget()
        guard first || widget else { return }
        async let todos: Void = MyTodos.shared.refresh()
        async let days: Void = CalendarStore.shared.load(.now)
        _ = await (todos, days)
        guard !Task.isCancelled else { hasRead = !first; return }
        save()
        await draw(anyway: true)
    }

    private func hasWidget() async -> Bool {
        #if DEBUG
        if PreviewServer.on { return true }
        #endif
        let mine = [WidgetStore.kind, WidgetStore.lockKind]
        return (try? await WidgetCenter.shared.currentConfigurations())?.contains { mine.contains($0.kind) } ?? false
    }

    // MARK: - The day

    private func save(leaving: Bool = false) {
        // Between two spaces the lists are still the old one's.
        guard WidgetStore.signedIn == true, !WorkspaceService.shared.isSwitching, let space = AppAPI.workspace?.uuidString.lowercased() else { return }
        let needs = NeedsYou.shared, todos = MyTodos.shared, calendar = CalendarStore.shared
        guard needs.loaded else { return }
        // A part that hasn't been read here stays as it was.
        let kept = WidgetStore.day.flatMap { $0.workspace == space ? $0 : nil }
        let readAt = needs.readAt ?? .now
        // The widget read a newer one itself, while the app slept.
        if let kept, kept.readAt > readAt { return }
        let old = kept?.eventsKept(at: .now), calendarAt = calendar.readAt(.now).flatMap { Calendar.current.isDateInToday($0) ? $0 : nil }
        let mine = todos.mine(without: needs.working)
        let today = Calendar.current.startOfDay(for: .now), tomorrow = Calendar.current.date(byAdding: .day, value: 1, to: today) ?? today
        var seen: Set<String> = []
        let events = (calendar.events(on: today) + calendar.events(on: tomorrow)).compactMap { event -> WidgetDay.Event? in
            guard let span = event.span, seen.insert(event.id).inserted else { return nil }
            return WidgetDay.Event(id: event.id, title: event.title, start: span.start, end: span.end, allDay: event.allDay, color: event.accountColor)
        }
        let day = WidgetDay(
            workspace: space, agentName: OwnAgent.shared.name, readAt: readAt, count: needs.count,
            needs: needs.items.prefix(20).map { .init(id: $0.id, kind: $0.kind, title: $0.title, hasDraft: $0.draftID != nil, signsIn: $0.site != nil) },
            events: calendarAt != nil ? events : old?.events,
            todos: todos.loaded ? mine.prefix(10).map { .init(id: $0.id.uuidString.lowercased(), title: $0.title, due: $0.dueAt) } : kept?.todos ?? [],
            todoCount: todos.loaded ? mine.count : kept?.todoCount ?? 0,
            eventsAt: calendarAt ?? old?.at, todosAt: todos.loaded ? todosAt : kept.map { $0.todosAt ?? $0.readAt })
        WidgetStore.day = day
        // iPhone counts how often a widget is drawn again: only for something new, and so its age is right when the app is left.
        guard leaving || !day.shows(sameAs: shown) else { return }
        shown = day
        reload()
    }

    private func reload() {
        WidgetCenter.shared.reloadTimelines(ofKind: WidgetStore.kind)
        WidgetCenter.shared.reloadTimelines(ofKind: WidgetStore.lockKind)
    }

    // MARK: - A recording

    private func recording() {
        let before = WidgetStore.recording
        beat()
        let now = WidgetStore.recording
        if (before == nil) != (now == nil) || before?.paused != now?.paused { reload() }
    }

    /// Says that it still runs, or that it has ended.
    private func beat() {
        let recorder = iOSRecordingService.shared
        let length = recorder.elapsedSeconds
        WidgetStore.recording = recorder.isRecording || recorder.isPaused
            ? WidgetRecording(since: Date.now.addingTimeInterval(-length), paused: recorder.isPaused ? length : nil, beat: .now) : nil
    }

    // MARK: - The agent's pictures

    /// - Parameter anyway: with the usual look where the person's own couldn't be read, so there is a face at all.
    private func draw(anyway: Bool = false) async {
        let look = ["color": OwnAgent.shared.look.color, "hat": OwnAgent.shared.look.hat, "wear": OwnAgent.shared.look.wear]
        let words = look.sorted { $0.key < $1.key }.map { "\($0.key) \($0.value)" }.joined(separator: ", ")
        guard OwnAgent.shared.known || (anyway && WidgetStore.drawn == nil), !drawing, WidgetStore.signedIn == true, WidgetStore.drawn != words else { return }
        drawing = true
        defer {
            drawing = false
            // It was changed meanwhile, or came late.
            if WidgetStore.drawn == words { Task { await draw() } }
        }
        let asked = round
        for (face, status) in [(WidgetStore.Face.resting, iOSAgentOrb.Status.resting), (.needs, .needs), (.listening, .listening)] {
            for dark in [false, true] {
                let key = AgentFaces.Key(look: look, dark: dark, status: status, size: 60)
                await AgentFaces.shared.draw(key)
                guard asked == round, let picture = AgentFaces.shared.pictures[key]?.pngData() else { return }
                WidgetStore.save(picture, face, dark: dark)
            }
        }
        WidgetStore.drawn = words
        reload()
    }

    // MARK: - The widget's key

    private static let installKey = "ni.widget.install"
    private var install: String {
        if let known = UserDefaults.standard.string(forKey: Self.installKey) { return known }
        let new = UUID().uuidString.lowercased()
        UserDefaults.standard.set(new, forKey: Self.installKey)
        return new
    }

    /// One for this iPhone and this space, renewed while the app is used. Where the server doesn't give one yet,
    /// the widget shows what the app saved.
    private func ask() async {
        guard !asking, let space = AppAPI.workspace else { return }
        #if DEBUG
        if PreviewServer.on {
            if let server = PreviewServer.value("-previewWidget").flatMap(URL.init), server.scheme == "http" {
                WidgetStore.access = .init(key: "preview", server: server, workspace: space.uuidString.lowercased(), expires: .distantFuture)
            }
            return
        }
        #endif
        let server = EveChatAPI.appBaseURL, here = space.uuidString.lowercased()
        if let held = WidgetStore.access, held.workspace == here, held.server == server, held.expires > Date.now.addingTimeInterval(30 * 86400) { return }
        asking = true
        defer { asking = false }
        struct Answer: Decodable { let key: String; let expiresAt: String }
        let asked = round
        let answer: Answer? = try? await AppAPI.call("POST", "/api/account/widget-key", body: [
            "install_id": install, "bundle_id": Bundle.main.bundleIdentifier ?? "", "environment": PushNotificationService.environment], in: space)
        guard let answer, let expires = AppAPI.date(answer.expiresAt) else { return }
        let access = WidgetStore.Access(key: answer.key, server: server, workspace: here, expires: expires)
        // Signed out, or in another space, while it was on its way.
        guard asked == round, AppAPI.workspace == space else { return await WidgetServer.revoke(access) }
        WidgetStore.access = access
        await WidgetServer.tellPushToken()
    }

    // MARK: - Forgetting

    func changeSpace() {
        round += 1
        shown = nil
        todosAt = nil
        if let access = WidgetStore.access { Task { await WidgetServer.revoke(access) } }
        WidgetStore.forgetDay()
        reload()
        Task { await read() }
    }

    /// Nothing of the person stays on the Home Screen, and the widget's key stops working.
    func forgetPerson() {
        round += 1
        shown = nil
        todosAt = nil
        hasRead = false
        let access = WidgetStore.access
        WidgetStore.forgetPerson()
        reload()
        // Nobody waits for the server to sign out.
        if let access { Task { await WidgetServer.revoke(access) } }
    }
}

/// Opens what was pressed on the widget.
@MainActor
enum WidgetDoor {
    private static var latest = 0

    static func open(_ link: WidgetLink, in space: UUID?) {
        latest += 1
        let mine = latest
        Task {
            // A press can start the app: the session and the space come a moment later.
            for _ in 0..<200 where !ready { try? await Task.sleep(for: .milliseconds(100)) }
            guard ready, mine == latest else { return }
            if let space, space != AppAPI.workspace {
                do { try await WorkspaceService.shared.switchWorkspace(to: space) }
                catch { return Toasts.shared.show(AppAPI.words(error)) }
            }
            let router = AppRouter.shared
            router.cover = nil
            AskAnywhere.shared.answer = nil
            switch link {
            case .agent: router.go(to: .agent)
            case .need(let id): router.go(to: .agent); router.path = [.todo(.needs(id: id))]
            case .todo(let id):
                router.go(to: .agent)
                if let id = UUID(uuidString: id) { router.path = [.todo(.action(id: id))] }
            case .day: router.go(to: .home); router.path = [.calendar(.day(nil))]
            case .event(let id, let date): router.go(to: .home); router.path = [.calendar(.event(id: id, on: date))]
            }
        }
    }

    /// Signed in, and the space is known.
    static var ready: Bool {
        #if DEBUG
        if PreviewServer.on { return true }
        #endif
        return SupabaseManager.shared.isAuthenticated && WorkspaceService.shared.hasLoadedWorkspaces && AppAPI.workspace != nil
    }
}
