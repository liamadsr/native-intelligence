import Foundation

/// A change to code that waits to go in.
struct CodeChange: Decodable, Identifiable, Hashable {
    let id: String
    let repo: String
    let number: Int
    let title: String
    let url: String?
    let state: String?
    let draft: Bool?
    let mergeable: String?
    let mergeState: String?
    let reviewDecision: String?
    let checks: String?
    let changedFiles: Int?
    let headSha: String?
    let author: Author?
    let permission: String?
    let mergeMethods: [String]?
    let byViewer: Bool?
    let reviewAsked: Bool?
    struct Author: Decodable, Hashable { let login: String? }

    var waits: String? {
        ReviewsRules.waits(state: state, draft: draft == true, checks: checks, mergeable: mergeable, mergeState: mergeState, decision: reviewDecision,
                           permission: permission, methods: mergeMethods?.count ?? 0, sha: headSha)
    }
    var needsYou: Bool { state == "open" && (waits == nil || reviewAsked == true) }
    var from: String { byViewer == true ? "Your own work" : author?.login.map { "From \($0)" } ?? "From someone" }
    var summary: String {
        let checked = checks == "SUCCESS" ? "Every check passed." : checks == nil ? "Nothing checked it." : "\(waits ?? "Ready")."
        return "\(from). \(checked) \(ReviewsRules.files(changedFiles ?? 0))."
    }
}

struct CodeChangeFull: Decodable {
    let pr: CodeChange
    let body: String?
    let checks: [Check]?
    let files: [File]?
    let mergeBlocker: String?
    struct Check: Decodable, Hashable { let name: String?; let outcome: String? }
    struct File: Decodable, Hashable { let filename: String; let status: String?; let additions: Int?; let deletions: Int?; let patch: String? }
}

@MainActor
enum ReviewsAPI {
    struct Page: Decodable { let total: Int?; let prs: [CodeChange] }

    static func list(_ state: String) async throws -> Page {
        try await AppAPI.call("GET", "/api/account/github/reviews", query: ["state": state])
    }
    static func one(_ repo: String, _ number: Int) async throws -> CodeChangeFull {
        try await AppAPI.call("GET", "/api/account/github/reviews/pull", query: ["repo": repo, "number": "\(number)"])
    }

    /// Puts exactly what was seen in: the server refuses when it has changed since.
    static func merge(_ change: CodeChange) async throws {
        guard let sha = change.headSha, let method = ReviewsRules.method(change.mergeMethods ?? []) else { throw EveHTTPError(status: 409, code: nil, message: "It isn’t ready yet.") }
        let _: AppAPI.Done = try await AppAPI.call("POST", "/api/account/github/reviews/merge", body: ["repo": change.repo, "number": change.number, "method": method, "sha": sha])
    }
}
