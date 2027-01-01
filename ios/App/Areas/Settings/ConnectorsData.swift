import Foundation

@MainActor
enum ConnectorsAPI {
    static let path = "/api/account/mcp-servers"

    struct Servers: Decodable { let servers: [ConnectorServer]? }
    private struct One: Decodable { let server: ConnectorServer? }
    struct Looked: Decodable { let server: ConnectorServer?; let newTools: [String]? }

    /// Nil when it isn't there any more. The server only answers with all of them.
    static func server(_ id: String) async throws -> ConnectorServer? {
        let all: Servers = try await AppAPI.call("GET", path)
        return all.servers?.first { $0.id == id }
    }

    /// The server looks at the address first, and keeps nothing it can't reach.
    static func add(name: String, address: String, token: String?) async throws -> ConnectorServer? {
        var body: [String: Any] = ["display_name": name, "server_url": address, "transport": NewServer.transport(address), "auth_type": token == nil ? "none" : "bearer"]
        if let token { body["access_token"] = token }
        let made: One = try await AppAPI.call("POST", path, body: body)
        return made.server
    }

    static func turn(_ id: String, on: Bool) async throws -> ConnectorServer? { try await change(id, ["is_enabled": on]) }

    static func set(_ tool: String, to permission: ToolPermission, of id: String) async throws -> ConnectorServer? {
        try await change(id, ["tool_permission": ["tools": [tool], "permission": permission.rawValue]])
    }

    static func lookForTools(_ id: String) async throws -> Looked { try await AppAPI.call("POST", "\(path)/\(AppAPI.segment(id))/refresh-tools") }

    static func disconnect(_ id: String) async throws {
        let _: AppAPI.Done = try await AppAPI.call("DELETE", "\(path)/\(AppAPI.segment(id))")
    }

    private static func change(_ id: String, _ body: [String: Any]) async throws -> ConnectorServer? {
        let now: One = try await AppAPI.call("PATCH", "\(path)/\(AppAPI.segment(id))", body: body)
        return now.server
    }

    /// A page of the website's connectors: "slack", "mcp/<id>", or the list.
    static func website(_ page: String = "") -> URL? { page.isEmpty ? SettingsAPI.connectorsPage : SettingsAPI.connectorsPage?.appending(path: page) }
}

/// One server as its page shows it. A choice shows at once; choices are written one after another,
/// so the last one pressed is the one that stays.
@MainActor
final class ServerModel: ObservableObject {
    enum Shown { case loading, here(ConnectorServer), gone, failed(Error) }

    let id: String
    @Published private(set) var shown: Shown = .loading
    @Published private(set) var looking = false
    /// Pressed, and not written yet.
    @Published private var turned: (on: Bool, press: Int)?
    @Published private var chosen: [String: (permission: ToolPermission, press: Int)] = [:]
    private var presses = 0
    private var writes: Task<Void, Never>?
    /// Goes up with every write, so an older read never puts an old answer back.
    private var version = 0

    init(id: String) { self.id = id }

    func isOn(_ server: ConnectorServer) -> Bool { turned?.on ?? server.isOn }
    func permission(_ tool: ConnectorTool, of server: ConnectorServer) -> ToolPermission { chosen[tool.name]?.permission ?? server.permission(tool) }

    func refresh() async {
        let asked = version
        do {
            let found = try await ConnectorsAPI.server(id)
            guard asked == version else { return }
            shown = found.map(Shown.here) ?? .gone
        } catch {
            if Task.isCancelled || error is CancellationError || (error as? URLError)?.code == .cancelled { return }
            // What is there stays.
            if case .here = shown { return }
            shown = .failed(error)
        }
    }

    func turn(on: Bool) {
        presses += 1
        let press = presses
        turned = (on, press)
        write { try await ConnectorsAPI.turn(self.id, on: on) } done: { if self.turned?.press == press { self.turned = nil } }
    }

    func set(_ tool: ConnectorTool, to permission: ToolPermission) {
        presses += 1
        let press = presses
        chosen[tool.name] = (permission, press)
        write { try await ConnectorsAPI.set(tool.name, to: permission, of: self.id) } done: { if self.chosen[tool.name]?.press == press { self.chosen[tool.name] = nil } }
    }

    func lookForTools() {
        guard !looking else { return }
        looking = true
        write {
            let found = try await ConnectorsAPI.lookForTools(self.id)
            let new = found.newTools?.count ?? 0
            Toasts.shared.show(new == 0 ? "No new tools" : new == 1 ? "1 new tool, blocked until you pick" : "\(new) new tools, blocked until you pick")
            return found.server
        } done: { self.looking = false }
    }

    private func write(_ ask: @escaping @MainActor () async throws -> ConnectorServer?, done: @escaping @MainActor () -> Void) {
        let before = writes
        version += 1
        writes = Task {
            await before?.value
            do {
                let now = try await ask()
                version += 1
                if let now { shown = .here(now) }
                done()
            } catch {
                version += 1
                Toasts.shared.show(AppAPI.words(error))
                await refresh()
                done()
            }
        }
    }
}
