import Foundation

/// What the agent may do with one tool of a connected server.
enum ToolPermission: String, CaseIterable {
    case allow, ask, blocked

    var label: String {
        switch self {
        case .allow: "Always allow"
        case .ask: "Needs approval"
        case .blocked: "Blocked"
        }
    }
}

/// A tool as its server lists it.
struct ConnectorTool: Decodable, Equatable, Identifiable {
    /// The server's own claims about it.
    struct Hints: Decodable, Equatable {
        var readOnlyHint: Bool?
        var destructiveHint: Bool?
        var title: String?
    }

    let name: String
    var annotations: Hints?
    var id: String { name }

    /// "get_draft_email" and "getDraftEmail" are "Get draft email"; the server's own title wins.
    var title: String {
        if let own = annotations?.title?.trimmingCharacters(in: .whitespacesAndNewlines), !own.isEmpty { return own }
        let apart = name.replacing(#/([a-z0-9])([A-Z])/#) { "\($0.output.1) \($0.output.2)" }
        let words = apart.split { $0.isWhitespace || "_-.".contains($0) }.map { word in
            word.count > 1 && word == word.uppercased() ? String(word) : word.lowercased()
        }
        let line = words.joined(separator: " ")
        return line.isEmpty ? name : line.prefix(1).uppercased() + line.dropFirst()
    }

    /// Its name says it only reads, and the server doesn't say otherwise.
    var isPlainRead: Bool {
        if annotations?.readOnlyHint == false || annotations?.destructiveHint == true { return false }
        return Self.readsByName(name)
    }

    static func readsByName(_ name: String) -> Bool {
        if name.contains(#/^(?:get_|list_|read_|find$|search|deep_search$|traverse$|download_)/#) { return true }
        let small = name.prefix(1).lowercased() + name.dropFirst()
        return small.contains(#/^(?:get|list|search|read|fetch|lookup|find|describe|view|show|retrieve|download|browse|count|inspect)(?:$|[_\-.:]|[A-Z0-9])/#)
    }
}

/// A connected MCP server. What a tool may do is worked out as the website does it
/// (`web/src/lib/mcp-client/tool-permissions.ts` and `approval-policy.ts`): change the two together.
struct ConnectorServer: Decodable, Equatable, Identifiable {
    let id: String
    let name: String
    let address: String
    var isOn: Bool
    let tools: [ConnectorTool]
    /// Its sign-in ran out.
    let needsSignIn: Bool
    /// What went wrong the last time it was asked, in the server's words.
    let problem: String?

    private let disabled: Set<String>
    /// Nil until its tools were listed once.
    private let allowed: Set<String>?
    private let mustAsk: Set<String>
    private let free: Set<String>

    /// Read from the website's answer with its names in camel case, as `AppAPI` does.
    private enum Keys: String, CodingKey {
        case id, displayName, serverUrl, isEnabled, disabledTools, allowedTools, requireApprovalTools, approvalFreeTools, toolsCache, lastError, reauthRequiredAt
    }

    init(from decoder: Decoder) throws {
        let box = try decoder.container(keyedBy: Keys.self)
        id = try box.decode(String.self, forKey: .id)
        name = try box.decodeIfPresent(String.self, forKey: .displayName) ?? "An app"
        address = try box.decodeIfPresent(String.self, forKey: .serverUrl) ?? ""
        isOn = try box.decodeIfPresent(Bool.self, forKey: .isEnabled) ?? true
        tools = try box.decodeIfPresent([ConnectorTool].self, forKey: .toolsCache) ?? []
        disabled = Set(try box.decodeIfPresent([String].self, forKey: .disabledTools) ?? [])
        allowed = try box.decodeIfPresent([String].self, forKey: .allowedTools).map(Set.init)
        mustAsk = Set(try box.decodeIfPresent([String].self, forKey: .requireApprovalTools) ?? [])
        free = Set(try box.decodeIfPresent([String].self, forKey: .approvalFreeTools) ?? [])
        problem = try box.decodeIfPresent(String.self, forKey: .lastError).flatMap { $0.isEmpty ? nil : $0 }
        // Where the server keeps the mark, it alone decides: an old message never makes a healthy one look expired.
        if box.contains(.reauthRequiredAt) {
            needsSignIn = try box.decodeIfPresent(String.self, forKey: .reauthRequiredAt)?.isEmpty == false
        } else {
            needsSignIn = problem?.contains(#/token expired|needs to be reconnected/#.ignoresCase()) == true
        }
    }

    var host: String { URL(string: address)?.host() ?? "" }
    /// The app this is, when it is one the website knows.
    var app: ConnectorApp? { ConnectorApp.at(address) }

    var about: String { tools.isEmpty ? "MCP server" : "MCP server, \(tools.count) \(tools.count == 1 ? "tool" : "tools")" }

    /// Listed by the server, and not added by the person yet.
    func isNew(_ tool: ConnectorTool) -> Bool { allowed.map { !$0.contains(tool.name) } ?? false }

    func onlyReads(_ tool: ConnectorTool) -> Bool {
        if isGitHubReadOnly { return tool.annotations?.readOnlyHint != false && tool.annotations?.destructiveHint != true }
        // A server nobody vetted isn't believed when it calls a tool harmless.
        return app != nil && tool.annotations?.readOnlyHint == true || tool.isPlainRead
    }

    /// False for what always asks, whatever anyone chose: a post, a campaign, a live database.
    func canAlwaysAllow(_ tool: ConnectorTool) -> Bool { app?.alwaysAsks != true || tool.isPlainRead }

    func permission(_ tool: ConnectorTool) -> ToolPermission {
        if disabled.contains(tool.name) || isNew(tool) { return .blocked }
        if !canAlwaysAllow(tool) || mustAsk.contains(tool.name) { return .ask }
        return free.contains(tool.name) || onlyReads(tool) ? .allow : .ask
    }

    private var isGitHubReadOnly: Bool {
        guard let url = URLComponents(string: address), url.scheme?.lowercased() == "https", url.host?.lowercased() == "api.githubcopilot.com",
              url.port == nil, url.query?.isEmpty != false else { return false }
        return url.path.contains(#/^/mcp(?:/x/[a-z_]+)?/readonly/?$/#)
    }
}

/// An MCP server the person types in.
enum NewServer {
    struct Wrong: LocalizedError, Equatable { let errorDescription: String? }

    /// The address as the server takes it: https, and a name to go to.
    static func address(_ typed: String) throws -> String {
        let text = typed.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { throw Wrong(errorDescription: "Paste the server’s address first.") }
        let full = text.contains("://") ? text : "https://" + text
        guard let url = URLComponents(string: full), let host = url.host, !host.isEmpty, !full.contains(where: \.isWhitespace) else {
            throw Wrong(errorDescription: "That isn’t an address. It looks like https://example.com/mcp.")
        }
        guard url.scheme?.lowercased() == "https" else { throw Wrong(errorDescription: "The address has to start with https://.") }
        return full
    }

    /// An older kind of server says so at the end of its address.
    static func transport(_ address: String) -> String {
        let path = URLComponents(string: address)?.path ?? ""
        return path.hasSuffix("/sse") || path.hasSuffix("/sse/") ? "sse" : "streamable_http"
    }

    static func name(_ typed: String) throws -> String {
        let text = typed.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { throw Wrong(errorDescription: "Give it a name first.") }
        guard text.count <= 100 else { throw Wrong(errorDescription: "That name is too long.") }
        return text
    }

    /// What went wrong, never with the token in it.
    static func words(_ message: String, hiding token: String) -> String {
        token.isEmpty ? message : message.replacingOccurrences(of: token, with: "•••")
    }
}
