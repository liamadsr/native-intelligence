import Foundation

struct ProjectRow: Decodable, Identifiable, Equatable {
    struct Progress: Decodable, Equatable { let totalActions: Int?; let completedActions: Int?; let canceledActions: Int? }
    let id: String
    var name: String
    let description: String?
    let icon: String?
    let color: String?
    let status: String?
    let isArchived: Bool?
    let targetDate: String?
    let createdAt: String?
    let updatedAt: String?
    let noteCount: Int?
    let progress: Progress?

    var isOpen: Bool { isArchived != true && !["completed", "canceled"].contains(status ?? "") }

    /// What it is, in its own words, or how much is in it.
    var about: String? {
        if let description, let first = CapturesRules.outcome(description) { return first }
        let left = progress.map { max(($0.totalActions ?? 0) - ($0.completedActions ?? 0) - ($0.canceledActions ?? 0), 0) } ?? 0
        let parts = [left > 0 ? "\(left) to do" : nil, noteCount.flatMap { $0 > 0 ? "\($0) \($0 == 1 ? "note" : "notes")" : nil }].compactMap { $0 }
        return parts.isEmpty ? "Nothing in it yet" : parts.joined(separator: ", ")
    }
}

/// The space's projects, through the website's own routes.
@MainActor
final class ProjectStore: ObservableObject {
    static let shared = ProjectStore()
    @Published private(set) var all: [ProjectRow] = []
    @Published private(set) var loaded = false
    @Published private(set) var problem: String?
    private var space: UUID?

    private init() {}

    private struct Rows: Decodable { let projects: [ProjectRow] }
    private struct One: Decodable { let project: ProjectRow }

    var open: [ProjectRow] { all.filter(\.isOpen) }
    var closed: [ProjectRow] { all.filter { !$0.isOpen } }
    func project(_ id: String) -> ProjectRow? { all.first { $0.id.lowercased() == id.lowercased() } }

    private static func path(_ id: String) -> String { "/api/account/projects/\(AppAPI.segment(id))" }

    func refresh() async {
        // Another space's projects are not these.
        if space != AppAPI.workspace { all = []; loaded = false; space = AppAPI.workspace }
        do {
            let rows: Rows = try await AppAPI.call("GET", "/api/account/projects", query: ["include_archived": "true", "sort": "updated_at"])
            guard space == AppAPI.workspace else { return }
            all = rows.projects
            loaded = true
            problem = nil
        } catch is CancellationError {
        } catch { problem = AppAPI.words(error) }
    }

    func add(_ name: String) async -> ProjectRow? {
        do {
            let made: One = try await AppAPI.call("POST", "/api/account/projects", body: ["name": name])
            all.insert(made.project, at: 0)
            return made.project
        } catch { Toasts.shared.show(AppAPI.words(error)); return nil }
    }

    func rename(_ project: ProjectRow, to name: String) async -> Bool { await change(project, ["name": name]) }

    /// Out of the list. Everything in it stays where it is.
    func close(_ project: ProjectRow) async -> Bool {
        guard await change(project, ["is_archived": true]) else { return false }
        Toasts.shared.show("Closed. The notes stay in Captures.") { _ = await ProjectStore.shared.change(project, ["is_archived": false]) }
        return true
    }

    func reopen(_ project: ProjectRow) async { _ = await change(project, project.isArchived == true ? ["is_archived": false] : ["status": "active"]) }

    private func change(_ project: ProjectRow, _ fields: [String: Any]) async -> Bool {
        do {
            let _: AppAPI.Done = try await AppAPI.call("PATCH", Self.path(project.id), body: fields)
            await refresh()
            return true
        } catch { Toasts.shared.show(AppAPI.words(error)); return false }
    }

    // MARK: - What is in one

    struct Todo: Decodable, Identifiable {
        let id: String
        let title: String?
        let confirmation: String?
        let dueAt: String?
        let allDay: Bool?
        let statusCategory: String?
        let assigneeName: String?
        let assigneeId: String?
    }

    struct Capture: Decodable, Identifiable {
        struct Person: Decodable { let name: String?; let email: String? }
        let id: String
        let title: String?
        let summary: String?
        let startedAt: String?
        let recordedAt: String?
        let createdAt: String?
        let participants: [Person]?
    }

    struct File: Decodable, Identifiable {
        let id: String
        let title: String?
        let updatedAt: String?
    }

    struct Inside {
        var todos: [Todo] = []
        var captures: [Capture] = []
        var files: [File] = []
        var isEmpty: Bool { todos.isEmpty && captures.isEmpty && files.isEmpty }
    }

    private struct Todos: Decodable { let actions: [Todo] }
    private struct Captures: Decodable { let captures: [Capture] }
    private struct Files: Decodable { let documents: [File] }

    func inside(_ id: String) async throws -> Inside {
        async let todos: Todos = AppAPI.call("GET", "/api/account/actions", query: ["project_id": id, "scope": "all", "status": "active"])
        async let captures: Captures = AppAPI.call("GET", "/api/account/captures", query: ["project_id": id])
        async let files: Files = AppAPI.call("GET", "/api/account/documents", query: ["project_id": id])
        return try await Inside(todos: todos.actions.filter { !["canceled", "completed"].contains($0.statusCategory ?? "") && !["dismissed", "suggested"].contains($0.confirmation ?? "") },
                                captures: captures.captures, files: files.documents)
    }

    /// Read by itself when the list doesn't have it yet.
    func one(_ id: String) async throws -> ProjectRow { try await (AppAPI.call("GET", Self.path(id)) as One).project }
}
