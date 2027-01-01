import Foundation

/// An email an agent wrote that waits for the person, read from the website's drafts. One that is
/// already in a mailbox goes from there; one that only the website holds goes from the person's own
/// mailbox. Both wait a minute, with Undo.
@MainActor
final class HeldDraft: ObservableObject {
    @Published private(set) var card: EmailDraftCard?
    /// The mailbox it leaves from, when the website holds the draft.
    @Published private(set) var from: Mailbox?
    @Published private(set) var problem: String?
    @Published private(set) var sending = false
    /// It was sent or thrown away somewhere else, so there is nothing left to send.
    @Published private(set) var gone = false
    /// The chat's card this was read again for. Until then the card's words are only what the chat says.
    @Published private(set) var confirmed: EmailDraftCard?
    private var row: Row?
    /// It was sent and nobody knows whether the website heard: looked up before it is sent again.
    private var unsure = false
    /// What to do when the person takes it back after Send. The page may be gone by then.
    var takenBack: (@MainActor () -> Void)?

    struct Mailbox: Decodable, Equatable {
        let id: String
        let capability: String?
        let accountEmail: String?
        let isEnabled: Bool?
        let isPrimary: Bool?
        let workspaceIds: [String]?
        let reauthRequiredAt: String?
    }

    private struct Row: Decodable {
        let id: String
        let accountId: String?
        let subject: String?
        let bodyText: String?
        let bodyHtml: String?
        let toEmails: [String]?
        let ccEmails: [String]?
        let status: String?
        let providerDraftId: String?
        let providerThreadId: String?
        let inReplyToMessageId: String?
        let isReply: Bool?
    }
    private struct Draft: Decodable { let draft: Row }
    private struct Accounts: Decodable { let accounts: [Mailbox]? }
    private struct Scheduled: Decodable {
        struct Row: Decodable { let id: String }
        let scheduled: Row
    }

    /// Whether there are words in it yet: the website makes the draft first and writes it after.
    var written: Bool { !(card?.body.isEmpty ?? true) }
    private var inMailbox: Bool { !(row?.providerDraftId ?? "").isEmpty && !(row?.providerThreadId ?? "").isEmpty }

    /// - Parameter name: who it is to, when the card knows: the draft holds addresses alone.
    @discardableResult
    func load(_ id: String, name: String?) async -> Bool {
        do {
            let answer: Draft = try await AppAPI.call("GET", "/api/account/email/drafts/\(AppAPI.segment(id))")
            let row = answer.draft
            self.row = row
            let to = (row.toEmails ?? []).enumerated().map { index, address in
                index == 0 && !address.contains("<") ? name.map { "\($0) <\(address)>" } ?? address : address
            }
            card = EmailDraftCard(draftID: inMailbox ? row.providerDraftId ?? row.id : row.id, threadID: row.providerThreadId ?? "", subject: row.subject ?? "", to: to,
                                  cc: row.ccEmails ?? [], bcc: [], body: row.bodyText ?? Self.plain(row.bodyHtml), isReply: row.isReply ?? !(row.providerThreadId ?? "").isEmpty, rowID: row.id)
            problem = nil
            // One on its way out from this phone is marked as approved, and can still be taken back.
            gone = !["pending_review", "edited"].contains(row.status ?? "pending_review") && card.map(CardActions.shared.state) == .waiting
            if !inMailbox { await findMailbox() }
            if let now = card { await DraftFacts.shared.load(now) }
            // The draft holds addresses alone; its conversation may know who they are.
            if let names = card.flatMap({ DraftFacts.shared.of($0)?.names }) {
                func named(_ list: [String]) -> [String] { list.map { one in one.contains("<") ? one : names[one.lowercased()].map { "\($0) <\(one)>" } ?? one } }
                card?.to = named(card?.to ?? [])
                card?.cc = named(card?.cc ?? [])
            }
            return true
        } catch is CancellationError {
        } catch let error as URLError where error.code == .cancelled {
        } catch let error as EveHTTPError where error.status == 404 || error.message.contains("single JSON object") || error.message.contains("no) rows") {
            // The website deletes a draft once it is sent or put away, and then answers that there is no such row.
            gone = true
            problem = card == nil ? "This draft was sent or put away." : nil
        } catch { problem = AppAPI.words(error) }
        return false
    }

    /// Reads it again for a card in the chat.
    func confirm(_ original: EmailDraftCard) async {
        guard let row = original.rowID, await load(row, name: original.to.first.flatMap { EmailDraftCard.split($0).name }) else { return }
        confirmed = original
        WaitingDrafts.shared.changed()
    }

    /// A new message, written here and shown before it goes.
    func compose(_ card: EmailDraftCard) async {
        row = nil
        self.card = card
        await findMailbox()
    }

    private func findMailbox() async {
        guard let answer: Accounts = try? await AppAPI.call("GET", "/api/oauth/status") else { return }
        let here = AppAPI.workspace?.uuidString.lowercased() ?? ""
        let usable = (answer.accounts ?? []).filter {
            $0.capability == "email" && $0.isEnabled != false && $0.reauthRequiredAt == nil && ($0.workspaceIds?.isEmpty != false || $0.workspaceIds?.contains { $0.lowercased() == here } == true)
        }
        // A reply goes from the mailbox it came to, or not at all: another one doesn't know the conversation.
        if let own = row?.accountId { from = usable.first { $0.id == own } } else { from = usable.first { $0.isPrimary == true } ?? usable.first }
    }

    /// Sends it in a minute. True when it is on its way.
    /// - Parameter seen: the card the person looked at. Nothing else is sent in its place.
    func send(_ seen: EmailDraftCard? = nil) async -> Bool {
        guard let card, !sending else { return false }
        if let seen, !CardActions.same(seen, card) { Toasts.shared.show("It has changed since. Look at it again before you send it."); return false }
        guard !gone, CardActions.shared.state(of: card) == .waiting else { Toasts.shared.show("This one isn’t waiting any more."); return false }
        sending = true
        defer { sending = false }
        if inMailbox {
            if let problem = await CardActions.shared.send(card) { Toasts.shared.show(problem); return false }
            CardActions.shared.onTakenBack[card.key] = takenBack
            // Whether it really went, so one that failed can be sent again.
            Task { await CardActions.shared.settle(card) }
            return true
        }
        guard let from else {
            Toasts.shared.show(row?.accountId == nil ? "Connect a mailbox first, under Connected apps." : "The mailbox it goes from isn’t connected here. Look under Connected apps.")
            return false
        }
        let shown = CardActions.shared.shown(card)
        guard !shown.to.isEmpty else { Toasts.shared.show("It has nobody to go to yet."); return false }
        // The same draft can be open on two pages.
        guard CardActions.shared.begin(card) else { return false }
        defer { CardActions.shared.end(card) }
        let at = Date().addingTimeInterval(SendByVoice.undoSeconds)
        var body: [String: Any] = ["send_at": at.formatted(.iso8601), "account_id": from.id,
                                   "to": shown.to.map { EmailDraftCard.split($0).address }, "cc": shown.cc.map { EmailDraftCard.split($0).address },
                                   "subject": shown.subject, "body_html": Self.html(shown.body)]
        if let thread = row?.providerThreadId, let answers = row?.inReplyToMessageId, !thread.isEmpty, !answers.isEmpty {
            body["reply_thread_id"] = thread
            body["in_reply_to_message_id"] = answers
        }
        do {
            let id = try await schedule(body, shown)
            CardActions.shared.took(card, as: id, at: at)
            CardActions.shared.onTakenBack[card.key] = takenBack
            if let kept = row?.id {
                await Self.mark(kept, "approved")
                // Taken back while that was on its way.
                if CardActions.shared.state(of: card) == .waiting { await Self.mark(kept, "pending_review") }
            }
            // Whether it really went, so one that failed can be sent again.
            Task { await CardActions.shared.settle(card) }
            return true
        } catch { Toasts.shared.show(AppAPI.words(error)); return false }
    }

    /// Asks for the send. When the answer got lost, it looks whether it was taken before anybody sends it twice.
    private func schedule(_ body: [String: Any], _ shown: EmailDraftCard) async throws -> String {
        if unsure, let id = try await already(shown) { unsure = false; return id }
        unsure = false
        do {
            let answer: Scheduled = try await AppAPI.call("POST", "/api/account/email/scheduled", body: body)
            return answer.scheduled.id
        } catch let error as URLError {
            unsure = true
            guard let id = try? await already(shown) else { throw error }
            unsure = false
            return id
        }
    }

    private func already(_ shown: EmailDraftCard) async throws -> String? {
        let to = Set(shown.to.map { EmailDraftCard.split($0).address.lowercased() })
        return try await CardActions.scheduled().first { $0.status != "failed" && $0.subject == shown.subject && Set(($0.toEmails ?? []).map { EmailDraftCard.split($0).address.lowercased() }) == to }?.id
    }

    /// Whether it still waits to be looked at. Best effort: the message itself is already on its way.
    static func mark(_ id: String, _ status: String) async {
        _ = try? await AppAPI.data("PATCH", "/api/account/email/drafts/\(AppAPI.segment(id))", body: ["status": status])
    }

    private static func html(_ words: String) -> String {
        let safe = words.replacingOccurrences(of: "&", with: "&amp;").replacingOccurrences(of: "<", with: "&lt;").replacingOccurrences(of: ">", with: "&gt;")
        return safe.components(separatedBy: "\n\n").map { "<p>" + $0.replacingOccurrences(of: "\n", with: "<br>") + "</p>" }.joined()
    }

    private static func plain(_ html: String?) -> String {
        (html ?? "").replacingOccurrences(of: #"(?i)<br\s*/?>|</p>"#, with: "\n", options: .regularExpression)
            .replacingOccurrences(of: "<[^>]+>", with: "", options: .regularExpression)
            .replacingOccurrences(of: "&nbsp;", with: " ").replacingOccurrences(of: "&lt;", with: "<").replacingOccurrences(of: "&gt;", with: ">")
            .replacingOccurrences(of: "&quot;", with: "\"").replacingOccurrences(of: "&#39;", with: "'").replacingOccurrences(of: "&amp;", with: "&")
            .trimmingCharacters(in: .whitespacesAndNewlines)
    }
}
