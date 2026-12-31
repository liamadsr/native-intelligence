import Foundation
import SwiftUI

/// Something that waits for the person: a card their agent put up, or a job that stopped to ask.
struct NeedItem: Identifiable, Equatable, Codable {
    enum Source: String, Codable { case card, work }
    let id: String
    let source: Source
    /// question, approval, draft_email, action_card, work_proposal; for a job, what it needs.
    let kind: String
    let title: String
    let detail: String?
    let at: Date?
    let actionID: String?
    let draftID: String?
    let to: String?

    /// In blue, before the detail.
    var status: String {
        switch kind {
        case "draft_email": draftID == nil ? "Ready to write" : "Ready to send"
        case "question", "needs_input": "Your choice"
        case "needs_review": "Ready to look at"
        case "approval": "Needs your yes"
        default: "Suggested"
        }
    }

    var section: NISection {
        switch kind {
        case "draft_email": .mail
        case "needs_input", "needs_review", "work_proposal": .agents
        default: .tasks
        }
    }
}

/// What needs the person, for Home, To do and the number on its icon. Two of the website's own lists
/// put together: the agent's cards, and the jobs that wait for an answer.
@MainActor
final class NeedsYou: ObservableObject {
    static let shared = NeedsYou()

    @Published private(set) var items: [NeedItem] = []
    @Published private(set) var loaded = false
    @Published private(set) var problem: String?
    /// The agents at work now, for "is on it".
    @Published private(set) var working: [WorkRow] = []
    @Published private(set) var roster: [Teammate] = []
    /// What the person’s own agent is called, once the server has said.
    var agentName: String? { roster.first { $0.isSystem == true }?.name }
    private var workspace: UUID?

    /// Emails that were written after a yes, or taken back after Send. The website has settled their cards, so
    /// they are kept here until they are sent or left out.
    private struct Written: Codable { let person: UUID; let space: UUID; let item: NeedItem }
    private static let writtenKey = "ni.needs.written"
    private var written: [Written] = UserDefaults.standard.data(forKey: writtenKey).flatMap { try? JSONDecoder().decode([Written].self, from: $0) } ?? [] {
        didSet {
            #if DEBUG
            if PreviewServer.on { return }
            #endif
            UserDefaults.standard.set(try? JSONEncoder().encode(written), forKey: Self.writtenKey)
        }
    }
    private var person: UUID? {
        #if DEBUG
        if PreviewServer.on { return AppAPI.workspace }
        #endif
        return SupabaseManager.shared.currentUser?.id
    }
    private var writtenHere: [NeedItem] {
        written.filter { $0.person == person && $0.space == AppAPI.workspace }.map(\.item)
    }
    func isKept(_ id: String) -> Bool { writtenHere.contains { $0.id == id } }

    func keep(_ item: NeedItem, draft: String) {
        guard let person, let space = AppAPI.workspace else { return }
        let kept = NeedItem(id: item.id, source: item.source, kind: item.kind, title: item.title, detail: item.detail, at: item.at, actionID: item.actionID, draftID: draft, to: item.to)
        written.removeAll { $0.item.id == item.id }
        written.append(Written(person: person, space: space, item: kept))
        if let at = items.firstIndex(where: { $0.id == item.id }) { items[at] = kept } else { items.append(kept); items.sort { ($0.at ?? .distantPast) > ($1.at ?? .distantPast) } }
    }

    var count: Int { items.count }

    private init() {}

    struct WorkRow: Decodable, Identifiable, Equatable {
        let id: String
        let workspaceId: String
        let kind: String?
        let status: String
        let title: String?
        let currentStep: String?
        let aiTeamMemberId: String?
        let createdAt: String?
        let lastBeatAt: String?
        struct Source: Decodable, Equatable { let actionId: String? }
        let source: Source?
    }

    struct Teammate: Decodable, Identifiable, Equatable {
        let id: String
        let workspaceId: String?
        let name: String
        let role: String?
        let isSystem: Bool?
        let systemKey: String?
    }

    private struct Cards: Decodable {
        let items: [Card]
        let asks: [Card]?
    }

    struct Card: Decodable {
        let id: String
        let workspaceId: String
        let kind: String
        let title: String?
        let why: String?
        let payload: Payload?
        let createdAt: String?
        struct Payload: Decodable {
            let displayText: String?
            let description: String?
            let emailToName: String?
            let emailToAddress: String?
            let emailSubject: String?
            let draftId: String?

            enum CodingKeys: String, CodingKey { case displayText, description, emailToName, emailToAddress, emailSubject, draftId }
            /// The payload differs by kind: a field that isn't words is left out rather than losing the card.
            init(from decoder: Decoder) throws {
                let c = try decoder.container(keyedBy: CodingKeys.self)
                func words(_ key: CodingKeys) -> String? { (try? c.decodeIfPresent(String.self, forKey: key)) ?? nil }
                displayText = words(.displayText)
                description = words(.description)
                emailToName = words(.emailToName)
                emailToAddress = words(.emailToAddress)
                emailSubject = words(.emailSubject)
                draftId = words(.draftId)
            }
        }
    }

    private struct Work: Decodable {
        let items: [WorkRow]
        let roster: [Teammate]?
    }

    func forget() {
        workspace = nil
        items = []
        working = []
        roster = []
        loaded = false
    }

    func refresh() async {
        guard let current = AppAPI.workspace else { return }
        if current != workspace {
            workspace = current
            items = []
            working = []
            roster = []
            loaded = false
        }
        let here = current.uuidString.lowercased()
        do {
            async let cards: Cards = AppAPI.call("GET", "/api/account/attention-items")
            async let work: Work = AppAPI.call("GET", "/api/account/agent-work", query: ["light": "1"])
            let (held, jobs) = try await (cards, work)
            guard AppAPI.workspace == current else { return }
            var found = (held.items + (held.asks ?? [])).filter { $0.workspaceId.lowercased() == here }.map { card in
                NeedItem(id: card.id, source: .card, kind: card.kind, title: card.title ?? card.payload?.displayText ?? "Something to look at",
                         detail: card.why ?? card.payload?.description, at: AppAPI.date(card.createdAt), actionID: nil,
                         draftID: card.payload?.draftId, to: card.payload?.emailToName ?? card.payload?.emailToAddress)
            }
            let mine = jobs.items.filter { $0.workspaceId.lowercased() == here }
            found += mine.filter { ["needs_input", "needs_review"].contains($0.status) }.map {
                NeedItem(id: $0.id, source: .work, kind: $0.status, title: $0.title ?? "A job", detail: $0.currentStep, at: AppAPI.date($0.lastBeatAt ?? $0.createdAt),
                         actionID: $0.source?.actionId, draftID: nil, to: nil)
            }
            // A card can come in both lists.
            var seen: Set<String> = []
            items = (writtenHere + found).filter { seen.insert($0.id).inserted }.sorted { ($0.at ?? .distantPast) > ($1.at ?? .distantPast) }
            working = mine.filter { ["queued", "running", "waiting_on_child"].contains($0.status) }
            roster = (jobs.roster ?? []).filter { ($0.workspaceId ?? here).lowercased() == here }
            problem = nil
            loaded = true
        } catch is CancellationError {
        } catch { problem = AppAPI.words(error) }
    }

    /// A card that has been answered leaves at once; the next refresh agrees.
    func drop(_ id: String) {
        items.removeAll { $0.id == id }
        if written.contains(where: { $0.item.id == id }) { written.removeAll { $0.item.id == id } }
    }

    /// Refreshes every minute while the app is up.
    func keepFresh() async {
        while !Task.isCancelled {
            await refresh()
            try? await Task.sleep(for: .seconds(60))
        }
    }

    enum Answer: String { case accept, dismiss, start }

    /// Yes, no, or start it. Only ever from a press.
    func answer(_ id: String, _ answer: Answer, with extra: [String: Any] = [:]) async throws {
        struct Settled: Decodable { let success: Bool?; let said: String? }
        let settled: Settled = try await AppAPI.call("PATCH", "/api/account/attention-items", body: extra.merging(["id": id, "action": answer.rawValue]) { $1 })
        drop(id)
        // The yes was taken, but what it was for didn't happen.
        if settled.success == false {
            throw EveHTTPError(status: 0, code: "NOT_DONE", message: settled.said ?? "You said yes, but it didn’t go through. Ask your agent why.")
        }
    }
}
