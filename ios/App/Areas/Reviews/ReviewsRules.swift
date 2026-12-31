import Foundation

enum ReviewsRules {
    /// Why it can't go in yet, in plain words, or nil when it can. The server decides again on the press.
    static func waits(state: String?, draft: Bool, checks: String?, mergeable: String?, mergeState: String?, decision: String?, permission: String?, methods: Int, sha: String?) -> String? {
        if state != "open" { return state == "merged" ? "It’s in" : "Closed" }
        if draft { return "A draft" }
        if ["PENDING", "EXPECTED"].contains(checks) { return "Still being checked" }
        if ["FAILURE", "ERROR"].contains(checks) { return "A check didn’t pass" }
        if mergeable == "CONFLICTING" || mergeState == "DIRTY" { return "It clashes with a newer change" }
        if decision == "CHANGES_REQUESTED" { return "Someone asked for changes" }
        if decision == "REVIEW_REQUIRED" { return "Someone has to approve it first" }
        if !["WRITE", "MAINTAIN", "ADMIN"].contains(permission) { return "Someone else puts this one live" }
        if !["CLEAN", "HAS_HOOKS"].contains(mergeState) || methods == 0 || sha == nil { return "Not ready yet" }
        return nil
    }

    /// One commit for the whole change, where the repository allows it.
    static func method(_ allowed: [String]) -> String? { ["squash", "merge", "rebase"].first(where: allowed.contains) }

    static func files(_ n: Int) -> String {
        let words = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine"]
        return "\(words.indices.contains(n) ? words[n] : "\(n)") \(n == 1 ? "file" : "files") changed"
    }
}
