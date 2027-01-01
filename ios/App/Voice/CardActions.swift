import Foundation
import Supabase
import SwiftUI

/// What the buttons on the agent's cards do, and what has become of each card. A message the phone
/// sends waits a minute on the server, so it goes even if the app is closed, and Undo takes it back.
@MainActor
final class CardActions: ObservableObject {
    static let shared = CardActions()

    enum State: Codable, Equatable {
        case waiting
        /// On its way out: the server's id for it, and when it goes.
        case going(id: String, at: Date)
        case sent(at: Date)
        case discarded
    }

    /// What became of a card, and when, so the oldest are the ones forgotten.
    private struct Kept: Codable { var state: State; var at: Date; var changed: Bool? }
    @Published private var kept: [String: Kept] = CardActions.load()
    /// The person's own changes to a draft, before it goes.
    @Published private var edits: [String: Edit] = [:]
    /// A change belongs to the words it was made in: once the agent has written it anew, the new words are the draft.
    private struct Edit { let base: EmailDraftCard; let now: EmailDraftCard }
    /// The words each draft was last shown with.
    private var bases: [String: EmailDraftCard] = [:]
    /// Drafts being sent right now, so a second press does nothing.
    @Published private(set) var busy: Set<String> = []

    private init() {}

    func state(of draft: EmailDraftCard) -> State {
        // By the id that lasts, where there is one: a changed draft has a new id in the mailbox.
        (draft.rowID.flatMap { kept[$0] } ?? kept[draft.draftID])?.state ?? .waiting
    }

    /// Whether a draft, by its id in the mailbox, was sent from this phone or put away.
    func isAway(_ draft: String?) -> Bool {
        guard let draft, let state = kept[draft]?.state else { return false }
        return state != .waiting
    }

    /// Once its minute is over: whether it really went. It stays "going" until the server says.
    func settle(_ original: EmailDraftCard) async {
        guard case .going(let id, let at) = state(of: original) else { return }
        try? await Task.sleep(for: .seconds(max(0, at.timeIntervalSinceNow) + 8))
        for _ in 0..<10 {
            guard !Task.isCancelled, case .going(id, _) = state(of: original) else { return }
            if let rows = try? await Self.scheduled() {
                guard let row = rows.first(where: { $0.id == id }) else { return set(original, .sent(at: at)) }
                if row.status == "failed" {
                    set(original, .waiting)
                    await reopen(original)
                    return Toasts.shared.show("“\(original.subject)” didn’t go. It’s still a draft.", seconds: 7)
                }
            }
            try? await Task.sleep(for: .seconds(20))
        }
    }

    /// The sends the server still holds: waiting, on their way, or failed.
    struct Held: Decodable { let id: String; let status: String?; let subject: String?; let toEmails: [String]?; let createdAt: String? }
    static func scheduled() async throws -> [Held] {
        struct Answer: Decodable { let scheduled: [Held] }
        let answer: Answer = try await AppAPI.call("GET", "/api/account/email/scheduled")
        return answer.scheduled
    }

    /// The draft with the person's changes.
    func shown(_ draft: EmailDraftCard) -> EmailDraftCard {
        if let edit = edits[draft.draftID], Self.same(edit.base, draft) { return edit.now }
        bases[draft.draftID] = draft
        return draft
    }

    static func same(_ a: EmailDraftCard, _ b: EmailDraftCard) -> Bool {
        func people(_ list: [String]) -> [String] { list.map { EmailDraftCard.split($0).address.lowercased() } }
        return a.subject == b.subject && a.body == b.body && people(a.to) == people(b.to) && people(a.cc) == people(b.cc) && people(a.bcc) == people(b.bcc)
    }

    func edit(_ draft: EmailDraftCard) {
        edits[draft.draftID] = Edit(base: bases[draft.draftID] ?? draft, now: draft)
        // Otherwise "make it shorter" would go back to the agent's own words.
        AgentCall.shared.tellLater("The person changed the draft “\(draft.subject)” (draft \(draft.draftID)) by hand. It now reads:\n\(draft.body)")
    }

    // MARK: - Sending

    /// Said "send it": sends when the rule allows it. Returns what to say.
    func sendByVoice(_ original: EmailDraftCard) async -> String {
        let draft = shown(original)
        if let reason = await needsPress(original) { return reason.said }
        // Changed by hand while it was being checked.
        guard shown(original) == draft else { return SendByVoice.Reason.unchecked.said }
        if let row = original.rowID {
            guard await WaitingDrafts.shared.held(row).send(original) else { return "It didn’t go. It’s still a draft." }
        } else if let problem = await send(original) { return problem }
        let others = draft.recipients.count - 1
        return "Sending it to \(draft.toName)\(others > 0 ? " and \(others) more" : ""). You have a minute to undo."
    }

    /// Why this draft can't go on "send it" alone, for the line under the card.
    func needsPress(_ original: EmailDraftCard) async -> SendByVoice.Reason? {
        let draft = shown(original)
        // It was sent with changes once and taken back: the words in the mailbox aren't the card's any more.
        if draft == original, (original.rowID.flatMap { kept[$0] } ?? kept[original.draftID])?.changed == true { return .unchecked }
        if DraftFacts.shared.of(original) == nil { await DraftFacts.shared.load(original) }
        let facts = DraftFacts.shared.of(original)
        let people = draft.recipients + (draft.bcc.isEmpty ? facts?.bcc ?? [] : []).map(EmailDraftCard.split)
        let known = await KnownPeople.among(people.map(\.address))
        if case .needsPress(let reason) = SendByVoice.decide(recipients: people, subject: draft.subject, body: draft.body, files: facts?.files ?? [], known: known) { return reason }
        // Hidden copies and what is attached are only in the mailbox. Not read yet, or not readable: not known.
        if facts == nil, original.inMailbox { return .unchecked }
        return nil
    }

    /// Takes a draft for sending, so a second press anywhere does nothing. False when it is taken already.
    func begin(_ draft: EmailDraftCard) -> Bool { busy.insert(draft.key).inserted }
    func end(_ draft: EmailDraftCard) { busy.remove(draft.key) }

    /// Sends the draft in a minute. Returns what went wrong, or nil.
    @discardableResult
    func send(_ original: EmailDraftCard) async -> String? {
        switch state(of: original) {
        case .waiting: break
        case .going: return "It’s already on its way."
        case .sent: return "It has already gone."
        case .discarded: return "This one was put away."
        }
        guard !original.threadID.isEmpty else { return "I can’t send this one from here. It’s in your drafts, in Mail." }
        guard begin(original) else { return "It’s being sent." }
        defer { end(original) }
        let draft = shown(original)
        let at = Date().addingTimeInterval(SendByVoice.undoSeconds)
        var body: [String: Any] = ["send_at": at.formatted(.iso8601), "thread_id": draft.threadID, "draft_id": draft.draftID,
                                   "shown": ["to": draft.recipients.map(\.address), "subject": draft.subject]]
        if draft != original {
            body["edits"] = ["to": draft.to.map { EmailDraftCard.split($0).address }, "cc": draft.cc.map { EmailDraftCard.split($0).address },
                             "bcc": (draft.bcc.isEmpty ? DraftFacts.shared.of(original)?.bcc ?? [] : draft.bcc).map { EmailDraftCard.split($0).address }, "subject": draft.subject, "body": draft.body] as [String: Any]
        }
        do {
            let answer: ScheduledSend
            do { answer = try await AppAPI.call("POST", "/api/account/email/scheduled", body: body) }
            catch let error as EveHTTPError where error.status == 404 && takenBack.contains(original.draftID) {
                // Sending it with changes gave the draft a new id in the mailbox.
                guard let now = await Self.moved(draft) else { throw error }
                body["draft_id"] = now
                answer = try await AppAPI.call("POST", "/api/account/email/scheduled", body: body)
            }
            took(original, as: answer.scheduled.id, at: at)
            return nil
        } catch { return AppAPI.words(error) }
    }

    /// The server took it, and sends it at that time.
    func took(_ original: EmailDraftCard, as id: String, at: Date) {
        let draft = shown(original)
        set(original, .going(id: id, at: at), changed: draft != original)
        AgentCall.shared.note("The email “\(draft.subject)” to \(draft.toName) goes out in a minute")
        Toasts.shared.show("Going to \(draft.toName) in a minute", seconds: 10) { [weak self] in await self?.undo(original) }
    }

    func undo(_ original: EmailDraftCard) async {
        guard case .going(let id, _) = state(of: original) else { return }
        do {
            let _: AppAPI.Done = try await AppAPI.call("POST", "/api/account/email/scheduled/\(AppAPI.segment(id))/cancel")
            set(original, .waiting)
            takenBack.insert(original.draftID)
            await reopen(original)
            onTakenBack.removeValue(forKey: original.key)?()
            AgentCall.shared.note("The email “\(original.subject)” was taken back and is a draft again")
            Toasts.shared.show("Taken back. It’s still a draft.")
        } catch let error as EveHTTPError where error.status == 409 {
            set(original, .sent(at: Date()))
            Toasts.shared.show("It has already gone.")
        } catch { Toasts.shared.show(AppAPI.words(error)) }
    }

    /// A send marks the website's draft as approved, and taking it back doesn't undo that: it waits again.
    private func reopen(_ original: EmailDraftCard) async {
        var row = original.rowID
        if row == nil, !original.threadID.isEmpty {
            struct Row: Decodable { let id: String; let status: String?; let providerDraftId: String?; let providerThreadId: String? }
            struct Answer: Decodable { let drafts: [Row]? }
            let answer: Answer? = try? await AppAPI.call("GET", "/api/account/email/drafts", query: ["status": "approved", "limit": "100"])
            let rows = answer?.drafts ?? [], there = rows.filter { $0.providerThreadId == original.threadID }
            // Sending it with changes may have given it a new id. Its conversation has one draft at a time.
            row = (rows.first { $0.providerDraftId == original.draftID } ?? (there.count == 1 ? there[0] : nil))?.id
        }
        guard let row else { return }
        await HeldDraft.mark(row, "pending_review")
        await WaitingDrafts.shared.reload(row)
    }

    /// What a page wants done when its draft is taken back, by draft. The page may be gone by then.
    var onTakenBack: [String: @MainActor () -> Void] = [:]
    /// Drafts taken back after Send.
    private var takenBack: Set<String> = []

    /// The id a draft has now: the one on its thread that says the same.
    private static func moved(_ draft: EmailDraftCard) async -> String? {
        struct Thread: Decodable {
            struct Message: Decodable { let id: String; let isDraft: Bool?; let subject: String?; let bodyText: String?; let bodyHtml: String? }
            let messages: [Message]?
        }
        func bare(_ text: String) -> String { text.filter { $0.isLetter || $0.isNumber } }
        guard let thread: Thread = try? await AppAPI.call("GET", "/api/account/email/threads/\(AppAPI.segment(draft.threadID))") else { return nil }
        let same = (thread.messages ?? []).filter { message in
            let words = message.bodyText.flatMap { $0.isEmpty ? nil : $0 } ?? MailRules.plain(message.bodyHtml ?? "")
            return message.isDraft == true && bare(words) == bare(draft.body)
        }
        return same.count == 1 ? same[0].id : nil
    }

    func discard(_ original: EmailDraftCard) async {
        do {
            let _: AppAPI.Done = try await AppAPI.call("POST", "/api/account/email/draft/delete", body: ["draft_id": original.draftID])
            set(original, .discarded)
        } catch { Toasts.shared.show(AppAPI.words(error)) }
    }

    /// The server's answer to a scheduled send.
    private struct ScheduledSend: Decodable {
        struct Row: Decodable { let id: String }
        let scheduled: Row
    }

    // MARK: - Kept on this phone

    private static let key = "ni.agent.cards.2"

    private func set(_ draft: EmailDraftCard, _ state: State, changed: Bool = false) {
        let now = Kept(state: state, at: Date(), changed: changed || (draft.rowID.flatMap { kept[$0] } ?? kept[draft.draftID])?.changed == true)
        for id in Set([draft.draftID, draft.key]) { kept[id] = now }
        // A hundred are plenty: older cards have scrolled far away. One on its way out is never forgotten.
        if kept.count > 120 {
            let old = kept.filter { if case .going = $0.value.state { false } else { true } }.sorted { $0.value.at < $1.value.at }
            for (id, _) in old.prefix(kept.count - 100) { kept[id] = nil }
        }
        UserDefaults.standard.set(try? JSONEncoder().encode(kept), forKey: Self.key)
    }

    private static func load() -> [String: Kept] {
        UserDefaults.standard.data(forKey: key).flatMap { try? JSONDecoder().decode([String: Kept].self, from: $0) } ?? [:]
    }
}

/// Whether the person already writes to someone: they have sent mail in a thread that names them, or
/// they work in the same workspace. The website's own rule (web/src/lib/autonomy/known.ts), read as
/// the person. Received mail alone doesn't count, and neither does a contact the agent added.
@MainActor
enum KnownPeople {
    /// The addresses among these the person writes to; nil when it couldn't be read, which counts as new.
    static func among(_ addresses: [String]) async -> Set<String>? {
        let wanted = Set(addresses.map { $0.lowercased() })
        guard !wanted.isEmpty, let user = SupabaseManager.shared.currentUser?.id, let workspace = WorkspaceService.shared.workspaceId else { return nil }
        struct Thread: Decodable {
            let participant_emails: [String]?
            let folder: String?
            let label_ids: [String]?
            let trust: String?
        }
        do {
            let threads: [Thread] = try await SupabaseManager.shared.client.from("email_thread_index")
                .select("participant_emails,folder,label_ids,trust")
                .eq("workspace_id", value: workspace.uuidString.lowercased())
                .eq("user_id", value: user.uuidString.lowercased())
                .overlaps("participant_emails", value: Array(wanted))
                .limit(500).execute().value
            var known: Set<String> = []
            for thread in threads where thread.trust == nil && (thread.folder == "sent" || thread.label_ids?.contains("SENT") == true) {
                known.formUnion((thread.participant_emails ?? []).map { $0.lowercased() }.filter(wanted.contains))
            }
            return known
        } catch { return nil }
    }
}
