import Foundation
import Supabase
import SwiftUI

/// One agent as the server lists it.
struct AgentSeat: Decodable, Identifiable, Hashable {
    let id: String
    let workspaceId: String?
    let name: String
    let role: String?
    let isSystem: Bool?
    let systemKey: String?
    /// Made by a person: the only kind the server lets anyone rename or remove here.
    let frontsOnly: Bool?
    let fronts: [String]?
    let speaksForAgent: String?
    let reachable: Bool?

    /// The one everybody has: it goes by the name the person gave it.
    var isOwn: Bool { systemKey == "assistant" }
    var canChange: Bool { frontsOnly == true }

    /// What it is for, in one line.
    var about: String {
        if let fronts, !fronts.isEmpty { return fronts.joined(separator: ", ") }
        if let speaksForAgent { return "Works as \(speaksForAgent)" }
        return switch systemKey {
        case "assistant": "Does whatever you hand it"
        case "captures": "Files what was said in your recordings"
        case "mail": "Drafts replies to the mail that needs one"
        case "prospecting": "Finds companies and people that fit what you sell"
        case "crm": "Keeps your contacts and companies up to date"
        case "evals": "Runs your tests and tells you how they did"
        default: role.map { AgentsRules.plain($0) } ?? "Ready for a job"
        }
    }
}

struct AgentJob: Decodable, Identifiable, Hashable {
    let id: String
    let workspaceId: String?
    let kind: String?
    let title: String?
    let status: String
    let currentStep: String?
    let resultSummary: String?
    let aiTeamMemberId: String?
    let createdAt: String?
    let finishedAt: String?
    let progress: Progress?

    struct Progress: Decodable, Hashable {
        let done: Double?
        let total: Double?
    }

    var isWorking: Bool { ["queued", "running", "waiting_on_child"].contains(status) }

    /// A small picture of the kind of work it was.
    var icon: String {
        switch kind {
        case "email_drafts", "email_import", "sequence_enrolment": "mail"
        case "triage_reconcile": "archive"
        case "flow_run", "skill_run": "repeat"
        case "coding_run", "local_agent": "code"
        case "prospecting", "crm_enrichment", "crm_import", "onboarding_research": "users"
        case "extraction": "audio-lines"
        case "studio_export": "video"
        default: "check"
        }
    }

    /// The quiet line under it.
    var line: String {
        switch status {
        case "needs_input": return currentStep ?? "Waiting for your answer"
        case "needs_review": return "Waiting for your yes"
        case "failed": return "It didn’t work"
        case "canceled": return "Stopped"
        case "skipped": return "Skipped"
        case "queued": return "Starts next"
        default: break
        }
        if isWorking {
            if let done = progress?.done, let total = progress?.total, total > 0 { return "\(Int(done)) of \(Int(total)) done" }
            return currentStep ?? "Working on it"
        }
        guard let at = AppAPI.date(finishedAt ?? createdAt) else { return resultSummary ?? "" }
        return Calendar.current.isDateInToday(at) ? "Today at \(at.formatted(date: .omitted, time: .shortened))" : at.formatted(.dateTime.month(.wide).day())
    }
}

struct AgentFlow: Decodable, Identifiable, Hashable {
    let id: String
    let name: String
    let description: String?
    let enabled: Bool?
    let triggerType: String?
    let triggerConfig: Trigger?
    let actions: [Step]?

    struct Trigger: Decodable, Hashable {
        let cadence: String?
        let time: String?
        let weekday: Int?
        let dayOfMonth: Int?
        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            cadence = try? c.decode(String.self, forKey: .cadence)
            time = try? c.decode(String.self, forKey: .time)
            weekday = try? c.decode(Int.self, forKey: .weekday)
            dayOfMonth = try? c.decode(Int.self, forKey: .dayOfMonth)
        }
        enum CodingKeys: String, CodingKey { case cadence, time, weekday, dayOfMonth }
    }

    struct Step: Decodable, Hashable, Identifiable {
        let id: String
        let type: String?
        let enabled: Bool?
        let config: Config?

        /// Each kind of step has its own fields: only words are read.
        struct Config: Decodable, Hashable {
            let instructions, tool, url, request: String?
            enum CodingKeys: String, CodingKey { case instructions, tool, url, request }
            init(from decoder: Decoder) throws {
                let c = try decoder.container(keyedBy: CodingKeys.self)
                instructions = try? c.decode(String.self, forKey: .instructions)
                tool = try? c.decode(String.self, forKey: .tool)
                url = try? c.decode(String.self, forKey: .url)
                request = try? c.decode(String.self, forKey: .request)
            }
        }

        var words: String {
            switch type {
            case "run_agent", "run_local_agent":
                let said = (config?.instructions ?? config?.request ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                return said.isEmpty ? "Works on it" : String(said.split(separator: "\n").first ?? "").prefix(140).description
            case "run_skill": return "Follows its instructions"
            case "call_tool": return AgentsRules.plain(config?.tool ?? "Uses a connected app")
            case "http_post": return config?.url.flatMap { URL(string: $0)?.host() }.map { "Sends it to \($0)" } ?? "Sends it on"
            case "archive_capture": return "Archives the recording"
            default: return "One more step"
            }
        }
        var icon: String {
            switch type {
            case "run_agent": "bot"
            case "run_local_agent": "code"
            case "call_tool": "arrow-up-right"
            case "http_post": "mail"
            case "archive_capture": "archive"
            default: "list-checks"
            }
        }
    }

    var when: String {
        AgentsRules.when(trigger: triggerType, cadence: triggerConfig?.cadence, time: triggerConfig?.time, weekday: triggerConfig?.weekday, day: triggerConfig?.dayOfMonth)
    }
    var isWeekly: Bool { triggerType == "schedule" && triggerConfig?.cadence == "weekly" }
}

struct AgentFlowRun: Decodable, Identifiable {
    let id: String
    let status: String?
    let firedAt: String?
    let errorMessage: String?

    var line: String {
        switch status {
        case "success": "Done"
        case "failed": "It didn’t work"
        default: "Still going"
        }
    }
}

struct Remembered: Identifiable, Equatable {
    enum Kind: Equatable { case mine, area(name: String, scope: String) }
    let id: String
    let text: String
    let from: String
    let kind: Kind
    var isMine: Bool { kind == .mine }
}

@MainActor
enum AgentsAPI {
    struct Everyone {
        var roster: [AgentSeat]
        var jobs: [AgentJob]
        /// Nil when they couldn’t be read.
        var flows: [AgentFlow]?
        func jobs(of seat: AgentSeat) -> [AgentJob] {
            jobs.filter { $0.isWorking && ($0.aiTeamMemberId == seat.id || (seat.isOwn && $0.aiTeamMemberId == nil)) }
        }
    }

    private struct Work: Decodable { let items: [AgentJob]; let roster: [AgentSeat]? }
    struct One: Decodable {
        struct Loop: Decodable { let id: String }
        var items: [AgentJob]
        let teammate: AgentSeat?
        /// What it does on a schedule.
        let loops: [Loop]?
    }
    private struct Flows: Decodable { let flows: [AgentFlow] }
    private struct Runs: Decodable { let runs: [AgentFlowRun]; let ownerOnly: Bool? }
    private struct Facts: Decodable { let facts: [Fact] }
    private struct Lines: Decodable { let lines: [Fact] }
    private struct Fact: Decodable {
        let id: String
        let text: String
        let status: String?
        let source: String?
        let area: String?
        let scope: String?
        let createdAt: String?
        var from: String {
            let day = AppAPI.date(createdAt).map { $0.formatted(.dateTime.month(.wide).day()) }
            if source == "edited" { return day.map { "You added this on \($0)" } ?? "You added this" }
            return day.map { "From \($0)" } ?? ""
        }
    }

    static func everyone() async throws -> Everyone {
        async let work: Work = AppAPI.call("GET", "/api/account/agent-work", query: ["light": "1"])
        // The list of agents stands without what they do on a schedule.
        async let flows: Flows? = try? AppAPI.call("GET", "/api/account/flows")
        let (found, repeating) = try await (work, flows)
        let here = AppAPI.workspace?.uuidString.lowercased()
        return Everyone(roster: (found.roster ?? []).filter { ($0.workspaceId?.lowercased() ?? here) == here && $0.reachable != false },
                        jobs: found.items.filter { ($0.workspaceId?.lowercased() ?? here) == here }, flows: repeating?.flows)
    }

    static func one(_ id: String) async throws -> One {
        var one: One = try await AppAPI.call("GET", "/api/account/agent-work", query: ["teammate": id])
        // What it handed to another agent comes along with its own; that is the other one's work.
        one.items.removeAll { $0.aiTeamMemberId.map { $0.lowercased() != id.lowercased() } ?? false }
        return one
    }

    static func rename(_ id: String, to name: String) async throws {
        let _: AppAPI.Done = try await AppAPI.call("PATCH", "/api/account/work-bots/\(AppAPI.segment(id))", body: ["name": name])
    }

    static func remove(_ id: String) async throws {
        let _: AppAPI.Done = try await AppAPI.call("DELETE", "/api/account/work-bots/\(AppAPI.segment(id))")
    }

    static func flow(_ id: String) async throws -> (flow: AgentFlow, runs: [AgentFlowRun]?, ownerOnly: Bool) {
        async let all: Flows = AppAPI.call("GET", "/api/account/flows")
        async let runs: Runs? = try? AppAPI.call("GET", "/api/account/flows/\(AppAPI.segment(id))/runs", query: ["limit": "5"])
        let (flows, times) = try await (all, runs)
        guard let flow = flows.flows.first(where: { $0.id == id }) else { throw EveHTTPError(status: 404, code: nil, message: "This isn’t here any more.") }
        return (flow, times?.runs, times?.ownerOnly == true)
    }

    struct Turned: Decodable { let flow: AgentFlow; let awaitingOwner: String? }

    /// The server can save it off all the same: its one time is past, or its owner has to say yes.
    static func turn(_ flow: String, on: Bool) async throws -> Turned {
        try await AppAPI.call("PATCH", "/api/account/flows/\(AppAPI.segment(flow))", body: ["enabled": on])
    }

    static func remembered() async throws -> [Remembered] {
        async let mine: Facts = AppAPI.call("GET", "/api/account/memory/profile")
        async let shop: Lines = AppAPI.call("GET", "/api/account/memory")
        let (facts, lines) = try await (mine, shop)
        return lines.lines.filter { $0.status != "proposed" }.map {
            Remembered(id: $0.id, text: $0.text, from: $0.from, kind: .area(name: $0.area ?? "knowledge", scope: $0.scope ?? "personal"))
        } + facts.facts.filter { $0.status != "proposed" }.map { Remembered(id: $0.id, text: $0.text, from: $0.from, kind: .mine) }
    }

    static func forget(_ thing: Remembered) async throws {
        let base = thing.isMine ? "/api/account/memory/profile/" : "/api/account/memory/"
        let _: AppAPI.Done = try await AppAPI.call("DELETE", base + AppAPI.segment(thing.id))
    }

    /// Undo of forgetting: the same words again, as something the person added.
    static func remember(_ thing: Remembered) async throws {
        switch thing.kind {
        case .mine: let _: AppAPI.Done = try await AppAPI.call("POST", "/api/account/memory/profile", body: ["text": thing.text])
        case .area(let area, let scope):
            let _: AppAPI.Done = try await AppAPI.call("POST", "/api/account/memory", body: ["area": area, "scope": scope, "text": thing.text])
        }
    }
}

/// The person's own agent: its name and how it looks, kept on their account.
@MainActor
final class OwnAgent: ObservableObject {
    static let shared = OwnAgent()

    @Published private(set) var name = "Joseph"
    @Published private(set) var look = AgentLook()
    /// Whether the two above are the person's own yet.
    @Published private(set) var known = false

    private struct Profile: Decodable {
        let assistantName: String?
        let agentOrb: AgentLook?
    }

    private init() {}

    func forget() {
        known = false
        name = "Joseph"
        look = AgentLook()
    }

    func refresh() async {
        guard let profile: Profile = try? await AppAPI.call("GET", "/api/account/profile") else { return }
        name = profile.assistantName ?? "Joseph"
        look = profile.agentOrb ?? AgentLook()
        known = true
    }

    func rename(_ new: String) async throws {
        let _: AppAPI.Done = try await AppAPI.call("PATCH", "/api/account/profile", body: ["assistant_name": new])
        name = new
    }

    func wear(_ new: AgentLook) async throws {
        let old = look
        look = new
        do {
            let _: AppAPI.Done = try await AppAPI.call("PATCH", "/api/account/profile", body: ["agent_orb": ["color": new.color, "hat": new.hat, "wear": new.wear]])
        } catch {
            if look == new { look = old }
            throw error
        }
        #if DEBUG
        if PreviewServer.on { return }
        #endif
        // Every other orb reads the look from the session.
        _ = try? await SupabaseManager.shared.client.auth.refreshSession()
    }
}

struct AgentLook: Decodable, Equatable {
    var color = "white"
    var hat = "none"
    var wear = "black"

    init() {}
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        color = (try? c.decode(String.self, forKey: .color)) ?? "white"
        hat = (try? c.decode(String.self, forKey: .hat)) ?? "none"
        wear = (try? c.decode(String.self, forKey: .wear)) ?? "black"
    }
    enum CodingKeys: String, CodingKey { case color, hat, wear }

    static let colors: [(id: String, name: String, hex: UInt32)] = [
        ("white", "White", 0xF4F2FA), ("all", "All colors", 0x3073FF), ("blue", "Blue", 0x2563EB), ("orange", "Orange", 0xE4570F),
        ("coral", "Coral", 0xF0707F), ("peach", "Peach", 0xF0AB78), ("gold", "Gold", 0xEFDB8E), ("lime", "Lime", 0xA5DA58),
        ("green", "Green", 0x22C072), ("turquoise", "Turquoise", 0x1ED3C6), ("sky", "Sky blue", 0x41C4FF), ("violet", "Violet", 0x9259FB),
        ("magenta", "Magenta", 0xD43AF5), ("pink", "Pink", 0xEE8BDB), ("slate", "Slate", 0x95A6C4),
    ]

    static func paint(_ hex: UInt32) -> Color {
        Color(red: Double(hex >> 16 & 0xFF) / 255, green: Double(hex >> 8 & 0xFF) / 255, blue: Double(hex & 0xFF) / 255)
    }

    /// "White, no hat".
    var words: String {
        let color = Self.colors.first { $0.id == self.color }?.name ?? "White"
        return "\(color), \(["beret": "a beret", "beanie": "a beanie"][hat] ?? "no hat")"
    }
}
