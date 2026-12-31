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

    @Published private var states: [String: State] = CardActions.load()
    /// The person's own changes to a draft, before it goes.
    @Published private var edits: [String: EmailDraftCard] = [:]
    /// Drafts being sent right now, so a second press does nothing.
    @Published private(set) var busy: Set<String> = []

    private init() {}

    func state(of draft: EmailDraftCard) -> State {
        let state = states[draft.draftID] ?? .waiting
        if case .going(_, let at) = state, at.addingTimeInterval(5) < Date() { return .sent(at: at) }
        return state
    }

    /// The draft with the person's changes.
    func shown(_ draft: EmailDraftCard) -> EmailDraftCard { edits[draft.draftID] ?? draft }
    func edit(_ draft: EmailDraftCard) { edits[draft.draftID] = draft }

    // MARK: - Sending

    /// Said "send it": sends when the rule allows it. Returns what to say.
    func sendByVoice(_ original: EmailDraftCard) async -> String {
        let draft = shown(original)
        let known = await KnownPeople.among(draft.recipients.map(\.address))
        switch SendByVoice.decide(recipients: draft.recipients, subject: draft.subject, body: draft.body, known: known) {
        case .needsPress(let reason): return reason.said
        case .send:
            if let problem = await send(original) { return problem }
            return "Sending it to \(draft.toName). You have a minute to undo."
        }
    }

    /// Why this draft can't go on "send it" alone, for the line under the card.
    func needsPress(_ original: EmailDraftCard) async -> SendByVoice.Reason? {
        let draft = shown(original)
        let known = await KnownPeople.among(draft.recipients.map(\.address))
        if case .needsPress(let reason) = SendByVoice.decide(recipients: draft.recipients, subject: draft.subject, body: draft.body, known: known) { return reason }
        return nil
    }

    /// Sends the draft in a minute. Returns what went wrong, or nil.
    @discardableResult
    func send(_ original: EmailDraftCard) async -> String? {
        guard state(of: original) == .waiting, busy.insert(original.draftID).inserted else { return nil }
        defer { busy.remove(original.draftID) }
        let draft = shown(original)
        let at = Date().addingTimeInterval(SendByVoice.undoSeconds)
        var body: [String: Any] = ["send_at": at.formatted(.iso8601), "thread_id": draft.threadID, "draft_id": draft.draftID,
                                   "shown": ["to": draft.recipients.map(\.address), "subject": draft.subject]]
        if draft != original {
            body["edits"] = ["to": draft.to.map { EmailDraftCard.split($0).address }, "cc": draft.cc.map { EmailDraftCard.split($0).address },
                             "bcc": draft.bcc.map { EmailDraftCard.split($0).address }, "subject": draft.subject, "body": draft.body] as [String: Any]
        }
        do {
            let answer: ScheduledSend = try await AppAPI.call("POST", "/api/account/email/scheduled", body: body)
            set(original, .going(id: answer.scheduled.id, at: at))
            let name = draft.toName
            AgentCall.shared.note("The email “\(draft.subject)” to \(name) was sent")
            Toasts.shared.show("Going to \(name) in a minute", seconds: 10) { [weak self] in await self?.undo(original) }
            return nil
        } catch { return AppAPI.words(error) }
    }

    func undo(_ original: EmailDraftCard) async {
        guard case .going(let id, _) = states[original.draftID] ?? .waiting else { return }
        do {
            let _: AppAPI.Done = try await AppAPI.call("POST", "/api/account/email/scheduled/\(AppAPI.segment(id))/cancel")
            set(original, .waiting)
            AgentCall.shared.note("The email “\(original.subject)” was taken back and is a draft again")
            Toasts.shared.show("Taken back. It’s still a draft.")
        } catch let error as EveHTTPError where error.status == 409 {
            set(original, .sent(at: Date()))
            Toasts.shared.show("It has already gone.")
        } catch { Toasts.shared.show(AppAPI.words(error)) }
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

    private static let key = "ni.agent.cards"

    private func set(_ draft: EmailDraftCard, _ state: State) {
        states[draft.draftID] = state
        // A hundred are plenty: older cards have scrolled far away.
        if states.count > 120 { states = Dictionary(uniqueKeysWithValues: states.suffix(100)) }
        UserDefaults.standard.set(try? JSONEncoder().encode(states), forKey: Self.key)
    }

    private static func load() -> [String: State] {
        UserDefaults.standard.data(forKey: key).flatMap { try? JSONDecoder().decode([String: State].self, from: $0) } ?? [:]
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
