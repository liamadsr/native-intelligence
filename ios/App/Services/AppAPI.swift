import Foundation

/// The website's own routes, as the person and in the workspace that is open.
/// Every page reads and writes through these, so the phone has the website's rules.
@MainActor
enum AppAPI {
    /// An answer whose fields don't matter.
    struct Done: Decodable {}

    static let decoder: JSONDecoder = {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        return decoder
    }()

    /// - Parameters:
    ///   - path: from `/api/…`; ids in it must already be safe for a path (`segment(_:)`).
    ///   - query: left out where nil.
    ///   - space: the space it belongs to, where that may no longer be the open one.
    static func call<T: Decodable>(_ method: String = "GET", _ path: String, query: [String: String?] = [:],
                                   body: [String: Any]? = nil, in space: UUID? = nil, as type: T.Type = T.self) async throws -> T {
        let data = try await data(method, path, query: query, body: body, in: space)
        if T.self == Done.self { return Done() as! T }
        return try decoder.decode(T.self, from: data)
    }

    /// The space that is open.
    static var workspace: UUID? {
        #if DEBUG
        if PreviewServer.on { return PreviewServer.workspace }
        #endif
        return WorkspaceService.shared.workspaceId
    }

    static func data(_ method: String = "GET", _ path: String, query: [String: String?] = [:], body: [String: Any]? = nil, in space: UUID? = nil) async throws -> Data {
        guard let workspace = space ?? workspace else { throw AIBackendError.notAuthenticated }
        var full = path
        let items = query.compactMap { key, value in value.map { URLQueryItem(name: key, value: $0) } }.sorted { $0.name < $1.name }
        if !items.isEmpty {
            var parts = URLComponents()
            parts.queryItems = items
            // A plus stays a plus: the server reads it as a space.
            full += "?" + (parts.percentEncodedQuery ?? "").replacingOccurrences(of: "+", with: "%2B")
        }
        #if DEBUG
        if PreviewServer.on { return try PreviewServer.data(method, full) }
        #endif
        let api = EveChatAPI.shared
        func once() async throws -> Data {
            let request = try await api.request(full, method: method, body: body, workspaceID: workspace)
            let (data, response) = try await api.session.data(for: request)
            try EveChatAPI.validate(response, data: data)
            return data
        }
        do { return try await once() }
        catch let error as EveHTTPError where error.status == 401 {
            try await api.refreshCredentials()
            return try await once()
        }
    }

    /// An id from a mailbox or a calendar, safe inside a path.
    static func segment(_ id: String) -> String {
        id.addingPercentEncoding(withAllowedCharacters: CharacterSet(charactersIn: "-_.~").union(.alphanumerics)) ?? id
    }

    /// What went wrong, in words for the page.
    static func words(_ error: Error) -> String {
        if let error = error as? URLError {
            return [.notConnectedToInternet, .networkConnectionLost, .dataNotAllowed].contains(error.code) ? "No signal." : "Couldn’t reach Native Intelligence."
        }
        if error is DecodingError { return "Something came back that this app can’t read." }
        return error.localizedDescription
    }

    /// The moment a server time names, with or without parts of a second; a bare day is that day here.
    nonisolated static func date(_ text: String?) -> Date? {
        guard let text, !text.isEmpty else { return nil }
        if text.count == 10 { return try? Date(text, strategy: Date.ISO8601FormatStyle(timeZone: .current).year().month().day().dateSeparator(.dash)) }
        if let date = try? Date(text, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true)) { return date }
        if let date = try? Date(text, strategy: .iso8601) { return date }
        // Postgres writes microseconds, and sometimes a space for the T.
        let tidy = text.replacingOccurrences(of: " ", with: "T").replacingOccurrences(of: #"\.\d+"#, with: "", options: .regularExpression)
        return try? Date(tidy, strategy: .iso8601)
    }
}
