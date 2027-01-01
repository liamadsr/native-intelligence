import Foundation

/// Something the agent can read or use.
struct Connection: Identifiable, Equatable {
    enum State: Equatable { case on, off, signInAgain, unknown }
    let id: String
    let name: String
    let detail: String
    var state: State
    /// "google", "slack": the service it is an account of.
    var provider: String?
    /// Whether signing in again can happen in this app: mail and calendars of Google and Microsoft.
    var signsInHere = false
    /// Set for an MCP server, which has a page of its own and can be turned off.
    var server: ConnectorServer?
}

/// Something the person let the agent do by itself.
struct EarnedKind: Decodable, Identifiable, Equatable {
    let key: String
    let label: String?
    let level: String?
    /// The most it may be given now: "tell" or "quiet". Nil while it hasn't earned it.
    var eligible: String?
    var id: String { key }
    /// The same kind, asking first.
    var asking: EarnedKind { EarnedKind(key: key, label: label, level: "ask") }
}

struct EarnedRules: Decodable {
    let enabled: Bool?
    /// "graduate" where work can be handed over.
    let mode: String?
    let kinds: [EarnedKind]?
    /// Only what it already does without asking.
    var allowed: [EarnedKind] { enabled == true ? (kinds ?? []).filter { ["tell", "quiet"].contains($0.level) } : [] }
    /// What it still asks for, and the person may hand over now.
    var offered: [EarnedKind] { enabled == true && mode == "graduate" ? (kinds ?? []).filter { !["tell", "quiet"].contains($0.level) && $0.eligible == "tell" } : [] }
    var shown: [EarnedKind] { allowed + offered }
}

@MainActor
enum SettingsAPI {
    private struct Accounts: Decodable { let accounts: [Account]? }
    private struct Account: Decodable {
        let id: String
        let provider: String?
        let capability: String?
        let accountEmail: String?
        let isEnabled: Bool?
        let reauthRequiredAt: String?
        /// The spaces it is used in.
        let workspaceIds: [String]?
    }
    private struct Slack: Decodable {
        let installations: [Team]?
        struct Team: Decodable { let teamId: String?; let teamName: String?; let tokenStored: Bool? }
    }
    private struct Payments: Decodable { let connected: Bool?; let chargesEnabled: Bool? }
    private struct Site: Decodable {
        let site: Place?
        struct Place: Decodable { let host: String? }
    }
    struct Billing: Decodable {
        let plan: Plan?
        let freeAccount: Bool?
        struct Plan: Decodable { let displayName: String? }
        var name: String { plan?.displayName ?? (freeAccount == true ? "Free" : "Your plan") }
    }

    static func billing() async throws -> Billing { try await AppAPI.call("GET", "/api/billing/status") }
    static func earned() async throws -> EarnedRules { try await AppAPI.call("GET", "/api/account/autonomy/earned") }

    /// "hand_over" or "revoke". The server looks at the record itself and can say no.
    static func decide(_ kind: EarnedKind, _ decision: String) async throws {
        let _: AppAPI.Done = try await AppAPI.call("POST", "/api/account/autonomy/earned", body: ["kind_key": kind.key, "decision": decision])
    }

    /// Nil when it couldn't be asked; a "not for you" or "not here" is an answer.
    private static func ask<T: Decodable>(_ path: String, _ type: T.Type) async -> (T?, asked: Bool) {
        do { return (try await AppAPI.call("GET", path), true) }
        catch let error as EveHTTPError where [403, 404].contains(error.status) { return (nil, true) }
        catch { return (nil, false) }
    }

    /// Mail and calendar accounts must load; the others say so when they couldn't be checked.
    static func connections() async throws -> [Connection] {
        async let accounts: Accounts = AppAPI.call("GET", "/api/oauth/status")
        async let servers = ask(ConnectorsAPI.path, ConnectorsAPI.Servers.self)
        async let slack = ask("/api/account/integrations/slack", Slack.self)
        async let payments = ask("/api/account/payments", Payments.self)
        async let site = ask("/api/account/website/keep", Site.self)
        let here = AppAPI.workspace?.uuidString.lowercased() ?? ""
        let own = try await accounts
        let ((apps, askedApps), (teams, askedTeams), (stripe, askedStripe), (website, askedSite)) = await (servers, slack, payments, site)

        var found: [Connection] = []
        let byLogin = Dictionary(grouping: (own.accounts ?? []).filter { $0.workspaceIds?.contains { $0.lowercased() == here } == true }) { "\($0.provider ?? "")|\($0.accountEmail ?? "")" }
        for key in byLogin.keys.sorted() {
            guard let same = byLogin[key], let first = same.first else { continue }
            let what = SettingsRules.reach(same.compactMap(\.capability))
            let expired = same.filter { $0.reauthRequiredAt != nil }
            found.append(Connection(id: key, name: SettingsRules.provider(first.provider ?? "Account"),
                                    detail: [what, first.accountEmail ?? ""].filter { !$0.isEmpty }.joined(separator: ", "),
                                    state: !expired.isEmpty ? .signInAgain : same.contains { $0.isEnabled != false } ? .on : .off, provider: first.provider,
                                    signsInHere: ConnectAccount.Kind(rawValue: first.provider ?? "") != nil && expired.allSatisfy { ["email", "calendar"].contains($0.capability) }))
        }
        if stripe?.connected == true {
            found.append(Connection(id: "stripe", name: "Stripe", detail: stripe?.chargesEnabled == false ? "Not ready to take payments yet" : "Invoices and payments", state: .on))
        }
        for team in teams?.installations ?? [] { found.append(Connection(id: "slack\(team.teamId ?? "")", name: "Slack", detail: team.teamName ?? "", state: team.tokenStored == false ? .signInAgain : .on, provider: "slack")) }
        if let host = website?.site?.host { found.append(Connection(id: "site", name: "Your website", detail: host, state: .on)) }
        for app in apps?.servers ?? [] {
            found.append(Connection(id: "app\(app.id)", name: app.name, detail: app.about, state: app.needsSignIn ? .signInAgain : app.isOn ? .on : .off, server: app))
        }
        for (name, asked) in [("Stripe", askedStripe), ("Slack", askedTeams), ("Your website", askedSite), ("Added apps", askedApps)] where !asked {
            found.append(Connection(id: "unknown \(name)", name: name, detail: "Couldn’t be checked", state: .unknown))
        }
        return found
    }

    /// Where everything but mail and calendars is connected.
    static var connectorsPage: URL? { URL(string: "/account/settings/connectors", relativeTo: EveChatAPI.shared.baseURL)?.absoluteURL }
}
