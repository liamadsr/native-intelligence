import Foundation
import SwiftUI

/// Something that waits for the person: a card their agent put up, or a job that stopped to ask.
struct NeedItem: Identifiable, Equatable, Codable {
    enum Source: String, Codable {
        case card, work
        /// An email draft that waits on its own, with no card about it.
        case draft
        /// As the agent's own lists call it.
        var called: String { switch self { case .card: "attention card"; case .work: "work item"; case .draft: "waiting draft" } }
    }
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
    /// The email it answers: the mailbox's own id for the thread.
    var threadID: String?
    /// Where the agent's browser needs the person to sign in.
    var site: String?

    /// The website's row of a draft that waits on its own.
    var draftRow: String? { source == .draft ? draftID : nil }

    /// In blue, before the detail.
    var status: String {
        switch kind {
        case "draft_email": draftID == nil ? "Ready to write" : "Ready to send"
        case "question", "needs_input": "Your choice"
        case "needs_review": "Ready to look at"
        case "approval": site == nil ? "Needs your yes" : "Needs you to sign in"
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
    /// When the list last came.
    private(set) var readAt: Date?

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
        let kept = NeedItem(id: item.id, source: item.source, kind: item.kind, title: item.title, detail: item.detail, at: item.at, actionID: item.actionID, draftID: draft, to: item.to, threadID: item.threadID)
        written.removeAll { $0.item.id == item.id }
        written.append(Written(person: person, space: space, item: kept))
        if let at = items.firstIndex(where: { $0.id == item.id }) { items[at] = kept } else { items.append(kept); items.sort { ($0.at ?? .distantPast) > ($1.at ?? .distantPast) } }
    }

    var count: Int { items.count }
    /// The person's own agent's jobs: what no other agent holds.
    var workingOwn: [WorkRow] {
        let others = Set(roster.filter { $0.isSystem != true }.map(\.id))
        return working.filter { job in job.aiTeamMemberId.map { !others.contains($0) } ?? true }
    }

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
            struct SignIn: Decodable { let site: String? }
            let browserSignIn: SignIn?

            enum CodingKeys: String, CodingKey { case displayText, description, emailToName, emailToAddress, emailSubject, draftId, browserSignIn }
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
                browserSignIn = (try? c.decodeIfPresent(SignIn.self, forKey: .browserSignIn)) ?? nil
            }
        }
    }

    private struct Work: Decodable {
        let items: [WorkRow]
        let roster: [Teammate]?
    }

    /// An email somebody wrote for the person, as the website keeps it until it is sent or left out.
    private struct Draft: Decodable {
        struct Thread: Decodable { let fromEmail: String?; let providerThreadId: String? }
        let id: String
        let subject: String?
        let toEmails: [String]?
        let status: String?
        let createdAt: String?
        let providerDraftId: String?
        let providerThreadId: String?
        let isReply: Bool?
        let emailThread: Thread?
        var thread: String? { [providerThreadId, emailThread?.providerThreadId].compactMap { $0 }.first { !$0.isEmpty } }
        var waits: Bool { ["pending_review", "edited"].contains(status ?? "") }
    }
    private struct Drafts: Decodable { let drafts: [Draft] }
    /// The last list that came, for when one read of it fails.
    private var drafts: [Draft] = []

    /// A draft as one thing to look at: who gets it, then what it is about.
    private static func item(_ draft: Draft) -> NeedItem {
        let to = draft.toEmails?.first.map(EmailDraftCard.split)
        let who = to.map { $0.name ?? $0.address }, answers = draft.isReply ?? (draft.thread != nil)
        let about = draft.subject.map { $0.replacingOccurrences(of: #"^(?i:re|fwd?):\s*"#, with: "", options: .regularExpression) }.flatMap { $0.isEmpty ? nil : $0 }
        return NeedItem(id: "draft:" + draft.id, source: .draft, kind: "draft_email", title: who.map { answers ? "Answer \($0)" : "Write to \($0)" } ?? about ?? "An email",
                        detail: about, at: AppAPI.date(draft.createdAt), actionID: nil, draftID: draft.id, to: to?.name, threadID: draft.thread)
    }

    func forget() {
        workspace = nil
        drafts = []
        items = []
        working = []
        roster = []
        loaded = false
    }

    func refresh() async {
        guard let current = AppAPI.workspace else { return }
        if current != workspace {
            workspace = current
            drafts = []
            items = []
            working = []
            roster = []
            loaded = false
        }
        let here = current.uuidString.lowercased()
        do {
            async let cards: Cards = AppAPI.call("GET", "/api/account/attention-items")
            async let work: Work = AppAPI.call("GET", "/api/account/agent-work", query: ["light": "1"])
            async let written = try? AppAPI.call("GET", "/api/account/email/drafts", query: ["status": "all", "limit": "100"]) as Drafts
            let (held, jobs) = try await (cards, work)
            let waiting = await written
            guard AppAPI.workspace == current else { return }
            if let waiting {
                drafts = waiting.drafts
                // Once the website's list agrees, one put back there shows again.
                leaving = leaving.filter { id in drafts.contains { $0.id == id && $0.waits } }
            }
            var found = (held.items + (held.asks ?? [])).filter { $0.workspaceId.lowercased() == here }.map { card in
                NeedItem(id: card.id, source: .card, kind: card.kind, title: card.title ?? card.payload?.displayText ?? "Something to look at",
                         detail: card.why ?? card.payload?.description, at: AppAPI.date(card.createdAt), actionID: nil,
                         draftID: card.payload?.draftId, to: card.payload?.emailToName ?? card.payload?.emailToAddress, site: card.payload?.browserSignIn?.site)
            }
            let mine = jobs.items.filter { $0.workspaceId.lowercased() == here }
            found += mine.filter { ["needs_input", "needs_review"].contains($0.status) }.map {
                NeedItem(id: $0.id, source: .work, kind: $0.status, title: $0.title ?? "A job", detail: $0.currentStep, at: AppAPI.date($0.lastBeatAt ?? $0.createdAt),
                         actionID: $0.source?.actionId, draftID: nil, to: nil)
            }
            // A draft with a card is that card. One on its way out doesn't wait any more.
            let threads = Dictionary(drafts.compactMap { draft in draft.thread.map { (draft.id, $0) } }) { a, _ in a }
            let kept = writtenHere
            found = found.map { item in var item = item; item.threadID = item.draftID.flatMap { threads[$0] }; return item }
            let carded = Set((kept + found).compactMap(\.draftID))
            found += drafts.filter { $0.waits && !carded.contains($0.id) && !carded.contains($0.providerDraftId ?? "") && !CardActions.shared.isAway($0.providerDraftId) && !CardActions.shared.isAway($0.id) && !leaving.contains($0.id) }.map(Self.item)
            // A card can come in both lists.
            var seen: Set<String> = []
            items = (kept + found).filter { seen.insert($0.id).inserted }.sorted { ($0.at ?? .distantPast) > ($1.at ?? .distantPast) }
            working = mine.filter { ["queued", "running", "waiting_on_child"].contains($0.status) }
            roster = (jobs.roster ?? []).filter { ($0.workspaceId ?? here).lowercased() == here }
            problem = nil
            readAt = .now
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

    /// Drafts left out here, until the website's list agrees.
    private var leaving: Set<String> = []

    /// Leaves out a draft that waits on its own.
    func leaveOut(draft: String, id: String) async throws {
        let _: AppAPI.Done = try await AppAPI.call("PATCH", "/api/account/email/drafts/\(AppAPI.segment(draft))", body: ["status": "dismissed"])
        leaving.insert(draft)
        drop(id)
    }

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
