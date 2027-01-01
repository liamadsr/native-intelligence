import Combine
import Foundation

/// The person's own list, for To do and for what came of a capture: ActionsService's list, sorted into
/// what is theirs, what waits for a yes, and what is done, with the changes To do makes to it.
@MainActor
final class MyTodos: ObservableObject {
    static let shared = MyTodos()

    @Published private(set) var all: [Action] = []
    @Published private(set) var loaded = false
    @Published private(set) var problem: String?
    /// Ticked a moment ago: they leave at once, and the server follows.
    @Published private(set) var leaving: Set<UUID> = []
    private var watching: Set<AnyCancellable> = []

    private init() {
        ActionsService.shared.$actions
            .receive(on: DispatchQueue.main)
            .sink { [weak self] in self?.take($0) }
            .store(in: &watching)
        // Another space or person: nothing is known until it has been asked.
        for name in [Notification.Name.workspaceDidChange, .userSignedOut] {
            NotificationCenter.default.publisher(for: name).receive(on: DispatchQueue.main).sink { [weak self] _ in
                self?.loaded = false
                self?.problem = nil
                Task { await self?.refresh() }
            }
            .store(in: &watching)
        }
    }

    private func take(_ rows: [Action]) {
        #if DEBUG
        if PreviewServer.on { return }
        #endif
        all = rows
    }

    func refresh() async {
        do {
            #if DEBUG
            if PreviewServer.on {
                let decoder = JSONDecoder()
                decoder.dateDecodingStrategy = .iso8601
                all = try decoder.decode([Action].self, from: PreviewServer.data("GET", "/rest/v1/actions"))
                loaded = true
                return
            }
            #endif
            _ = try await ActionsService.shared.fetchActions()
            problem = nil
            loaded = true
        } catch is CancellationError {
        } catch { problem = AppAPI.words(error) }
    }

    func todo(_ id: UUID) -> Action? { all.first { $0.id == id } }

    // MARK: - Sorted

    private var open: [Action] {
        all.filter { [.confirmed, .inProgress].contains($0.status) && !$0.isDismissed && !leaving.contains($0.id) && ($0.snoozedUntil ?? .distantPast) < .now }
    }

    private func isMine(_ todo: Action) -> Bool {
        guard let assignee = todo.assigneeId else { return true }
        return assignee == WorkspaceService.shared.activeMember?.id
    }

    /// Theirs, soonest first. One an agent is on stands under the agent instead.
    func mine(without working: [NeedsYou.WorkRow]) -> [Action] {
        let taken = Set(working.compactMap { $0.source?.actionId?.lowercased() })
        return open.filter { isMine($0) && !taken.contains($0.id.uuidString.lowercased()) }.sorted(by: Self.sooner)
    }

    /// Given to somebody else.
    var others: [Action] { open.filter { !isMine($0) }.sorted(by: Self.sooner) }

    /// Heard in a meeting or found in a mail, and not said yes to yet.
    var suggested: [Action] {
        all.filter { $0.status == .suggested && !$0.isDismissed && !leaving.contains($0.id) }.sorted { $0.createdAt > $1.createdAt }
    }

    var done: [Action] {
        all.filter { $0.status == .completed && !$0.isDismissed }.sorted { ($0.completedAt ?? $0.updatedAt) > ($1.completedAt ?? $1.updatedAt) }
    }

    private static func sooner(_ a: Action, _ b: Action) -> Bool {
        switch (a.dueAt, b.dueAt) {
        case let (x?, y?) where x != y: x < y
        case (_?, nil): true
        case (nil, _?): false
        default: a.createdAt > b.createdAt
        }
    }

    // MARK: - Changes

    /// Does it, or says why not.
    private func attempt(_ work: () async throws -> Void) async -> Bool {
        do { try await work(); return true }
        catch { Toasts.shared.show(AppAPI.words(error)); return false }
    }

    @discardableResult
    func finish(_ todo: Action) async -> Bool {
        guard leaving.insert(todo.id).inserted else { return false }
        let done = await attempt { _ = try await ActionsService.shared.completeAction(id: todo.id) }
        leaving.remove(todo.id)
        guard done else { return false }
        Toasts.shared.show("Done") { await MyTodos.shared.reopen(todo) }
        return true
    }

    func reopen(_ todo: Action) async {
        _ = await attempt { _ = try await ActionsService.shared.uncompleteAction(id: todo.id) }
    }

    /// Adds what was typed; false leaves the words in the box.
    func add(_ words: String) async -> Bool {
        let typed = TodoRules.typed(words)
        return await attempt {
            let made = try await ActionsService.shared.createAction(CreateActionDTO(title: typed.title, dueAt: typed.due, allDay: typed.due == nil ? nil : true))
            Toasts.shared.show(typed.due.map { "Added for \(Self.inside($0))" } ?? "Added") {
                _ = await MyTodos.shared.attempt { try await ActionsService.shared.deleteAction(id: made.id) }
            }
        }
    }

    /// Moves it to a day; nil takes the day away.
    func move(_ todo: Action, to day: Date?) async {
        guard await setDay(todo, day, allDay: true) else { return }
        Toasts.shared.show(day.map { "Moved to \(Self.inside($0))" } ?? "No day now") {
            _ = await MyTodos.shared.setDay(todo, todo.dueAt, allDay: todo.allDay)
        }
    }

    private func setDay(_ todo: Action, _ day: Date?, allDay: Bool) async -> Bool {
        var change = UpdateActionDTO(dueAt: day, allDay: allDay)
        change.dueAtWasSet = true
        return await attempt { _ = try await ActionsService.shared.updateAction(id: todo.id, change) }
    }

    func rewrite(_ todo: Action, title: String, notes: String) async -> Bool {
        await attempt { _ = try await ActionsService.shared.updateAction(id: todo.id, UpdateActionDTO(title: title, description: notes)) }
    }

    func delete(_ todo: Action) async -> Bool {
        await attempt { try await ActionsService.shared.deleteAction(id: todo.id) }
    }

    /// A suggestion becomes one of theirs.
    func keep(_ todo: Action) async {
        guard await attempt({ _ = try await ActionsService.shared.confirmAction(todo.id) }) else { return }
        Toasts.shared.show("It’s on your list")
    }

    @discardableResult
    func turnDown(_ todo: Action) async -> Bool {
        leaving.insert(todo.id)
        defer { leaving.remove(todo.id) }
        return await attempt { try await ActionsService.shared.dismissAction(todo.id) }
    }

    /// To a person in the space.
    func give(_ todo: Action, to member: SpacePeople.Person) async -> Bool {
        struct Whole: Decodable {
            struct Row: Decodable { struct One: Decodable { let id: String }; let assignees: [One]? }
            let action: Row
        }
        // It can have several people, and Undo gives it back to all of them.
        let whole: Whole? = try? await AppAPI.call("GET", "/api/account/actions/\(todo.id.uuidString.lowercased())")
        let before = whole?.action.assignees?.map(\.id) ?? [todo.assigneeId?.uuidString.lowercased()].compactMap { $0 }
        guard await assign(todo.id, to: [member.id]) else { return false }
        Toasts.shared.show("\(member.first) has it") { _ = await MyTodos.shared.assign(todo.id, to: before) }
        return true
    }

    private func assign(_ id: UUID, to members: [String]) async -> Bool {
        let done = await attempt {
            let _: AppAPI.Done = try await AppAPI.call("PATCH", "/api/account/actions/\(id.uuidString.lowercased())", body: ["assignee_ids": members])
        }
        if done { await refresh() }
        return done
    }

    /// To an agent, which starts on it now.
    func give(_ todo: Action, toAgent agent: NeedsYou.Teammate) async -> Bool {
        let path = "/api/account/actions/\(todo.id.uuidString.lowercased())"
        let done = await attempt {
            let _: AppAPI.Done = try await AppAPI.call("PATCH", path, body: ["assignee_ai_member_id": agent.id])
            let _: AppAPI.Done = try await AppAPI.call("POST", path + "/start-agent", body: [:])
        }
        guard done else { return false }
        Toasts.shared.show("\(agent.name) is on it")
        await NeedsYou.shared.refresh()
        return true
    }

    /// "today", "tomorrow", "Thursday", inside a sentence.
    static func inside(_ date: Date) -> String {
        let day = TodoRules.day(date)
        return ["Today", "Tomorrow", "Yesterday", "Next week"].contains(day) ? day.lowercased() : day
    }
}

/// The people in the space that is open.
@MainActor
final class SpacePeople: ObservableObject {
    static let shared = SpacePeople()

    struct Person: Decodable, Identifiable, Equatable {
        let id: String
        let displayName: String?
        let email: String?
        let isYou: Bool?

        var name: String { displayName.flatMap { $0.isEmpty ? nil : $0 } ?? email ?? "Someone" }
        var first: String { name.split(separator: " ").first.map(String.init) ?? name }
    }

    private struct Space: Decodable { let members: [Person]? }

    @Published private(set) var people: [Person] = []
    private var space: UUID?

    /// Everyone but the person.
    var others: [Person] {
        let me = WorkspaceService.shared.activeMember?.id.uuidString.lowercased()
        return people.filter { $0.isYou != true && $0.id.lowercased() != me }
    }

    func load() async {
        guard space != AppAPI.workspace || people.isEmpty else { return }
        guard let answer: Space = try? await AppAPI.call("GET", "/api/account/workspace") else { return }
        space = AppAPI.workspace
        people = answer.members ?? []
    }
}

extension NeedsYou {
    /// The agent a page speaks of when nothing says which one: the workspace's own.
    var agent: Teammate? { roster.first { $0.isSystem == true } ?? roster.first }
    /// The person’s own agent goes by the name they gave it.
    var agentCalled: String { agent.map { $0.isSystem == true ? OwnAgent.shared.name : $0.name } ?? "Your agent" }

    func name(of id: String?) -> String { roster.first { $0.id == id && $0.isSystem != true }?.name ?? agentCalled }
}
