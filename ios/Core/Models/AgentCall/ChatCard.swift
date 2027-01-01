import Foundation

/// Something in the conversation that is more than words: what one of the agent's tools gave back.
/// Read from the message's own parts, live and in a saved chat alike.
enum ChatCard: Equatable {
    case email(EmailDraftCard)
    /// Drafts that already wait, by their lasting ids. Each is read from the server when it is shown.
    case drafts([DraftRef])
    case list(ListCard)
    /// Held until the person says yes: the approval's id. The card itself is read from the server.
    case approval(id: String, message: String)
}

/// A draft the agent looked up. In a saved chat only its id is left.
struct DraftRef: Equatable {
    let id: String
    var mailboxID: String?
    var words: EmailDraftCard.Words?
}

struct EmailDraftCard: Equatable {
    /// What a draft said: kept when the agent changes it, so the change can be seen and undone.
    struct Words: Equatable {
        let subject: String
        let body: String
    }

    var draftID: String
    var threadID: String
    var subject: String
    var to: [String]
    var cc: [String]
    var bcc: [String]
    var body: String
    var isReply: Bool
    /// The website's own id for it. It lasts, where the mailbox's id changes with every rewrite.
    var rowID: String?
    /// The draft this one took the place of, by the id the agent used for it.
    var replaces: String?
    /// What it said before the agent's last change.
    var was: Words?

    /// The id that stays with it, where it has one.
    var key: String { rowID ?? draftID }
    /// Whether a mailbox holds it. Otherwise only the website does.
    var inMailbox: Bool { !threadID.isEmpty && draftID != rowID }

    /// With other words, and everything else as it was.
    func saying(_ subject: String, _ body: String) -> EmailDraftCard {
        var card = self
        card.subject = subject
        card.body = body
        return card
    }

    fileprivate func answers(to ids: Set<String>) -> Bool { ids.contains(draftID) || rowID.map(ids.contains) == true }

    /// `Nora Whitfield <nora@…>` or a bare address → the address and, where given, the name.
    static func split(_ recipient: String) -> (address: String, name: String?) {
        guard let open = recipient.lastIndex(of: "<"), let close = recipient.lastIndex(of: ">"), open < close else {
            return (recipient.trimmingCharacters(in: .whitespaces), nil)
        }
        let name = recipient[..<open].trimmingCharacters(in: CharacterSet(charactersIn: " \""))
        return (recipient[recipient.index(after: open)..<close].trimmingCharacters(in: .whitespaces), name.isEmpty ? nil : name)
    }

    var recipients: [(address: String, name: String?)] { (to + cc + bcc).map(Self.split) }
    /// Who it is to, for a line: "Nora Whitfield", or the address.
    var toName: String {
        guard let first = to.first.map(Self.split) else { return "" }
        let name = first.name ?? first.address
        return to.count > 1 ? "\(name) and \(to.count - 1) more" : name
    }
}

/// A list, a day or a record the agent put in the chat: its title and its first rows.
struct ListCard: Equatable {
    struct Row: Equatable, Identifiable {
        let id: String
        let title: String
        let detail: String?
    }

    /// list, board, record, calendar, mail, or one of the pages' names.
    let kind: String
    let entity: String?
    let title: String
    let rows: [Row]
    let count: Int
}

/// One piece of a reply, in the order it came.
enum ChatPiece: Equatable {
    case text(String)
    case card(ChatCard)
}

extension [ChatPiece] {
    /// The words among them.
    var said: String { compactMap { if case .text(let text) = $0 { text } else { nil } }.joined(separator: "\n") }
}

enum ChatPieces {
    /// A message's parts → what the phone shows. Only the last version of a draft is kept: each
    /// rewrite takes the place of the one before it. Two emails to different people both stay.
    static func from(_ parts: [[String: Any]]) -> [ChatPiece] {
        var pieces: [ChatPiece] = []
        for part in parts {
            switch part["type"] as? String {
            case "text":
                let text = (part["text"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                if !text.isEmpty { pieces.append(.text(text)) }
            case let type? where type == "dynamic-tool" || type.hasPrefix("tool-"):
                guard part["state"] as? String == "output-available" else { continue }
                let name = part["toolName"] as? String ?? String(type.dropFirst("tool-".count))
                if name == "discard_email_draft" {
                    let gone = Set(strings((part["input"] as? [String: Any])?["draft_ids"]).map { $0.hasPrefix("draft:") ? String($0.dropFirst(6)) : $0 })
                    if (part["output"] as? [String: Any])?["success"] as? Bool == true { pieces = without(gone, pieces) }
                } else if let card = card(name, part["input"] as? [String: Any] ?? [:], part["output"] as? [String: Any] ?? [:]) {
                    if case .email(let new) = card, new.replaces == nil {
                        pieces.removeAll { if case .card(.email(let old)) = $0 { people(old) == people(new) } else { false } }
                    }
                    // Looked up twice: the newer list says it all.
                    if case .drafts = card { pieces.removeAll { if case .card(.drafts) = $0 { true } else { false } } }
                    pieces.append(.card(card))
                }
            default: break
            }
        }
        return settled([pieces])[0]
    }

    /// A conversation's messages, oldest first, with each changed draft in the place of the one it changed,
    /// wherever that one stood. The new card keeps the old words; the old card is gone, so it can't be sent.
    static func settled(_ messages: [[ChatPiece]]) -> [[ChatPiece]] {
        var out: [[ChatPiece]] = []
        for pieces in messages {
            out.append([])
            let now = out.count - 1
            for piece in pieces {
                guard case .card(.email(var card)) = piece, let replaced = card.replaces else { out[now].append(piece); continue }
                let ids = Set([replaced, card.rowID].compactMap { $0 })
                var found = false
                for message in out.indices.reversed() {
                    for at in out[message].indices.reversed() {
                        switch out[message][at] {
                        case .card(.email(let old)) where old.answers(to: ids):
                            if !found { take(old, into: &card) }
                            found = true
                            out[message].remove(at: at)
                        case .card(.drafts(let refs)) where refs.contains(where: { ids.contains($0.id) || $0.mailboxID.map(ids.contains) == true }):
                            if !found, let words = refs.first(where: { ids.contains($0.id) || $0.mailboxID.map(ids.contains) == true })?.words, card.was == nil {
                                // Its subject there is fenced for the agent, so the change of subject isn’t known.
                                card.was = .init(subject: card.subject, body: words.body)
                            }
                            // Looked up in the same answer, only to find the one to change.
                            if message == now { out[message].remove(at: at) }
                            else { out[message].replaceSubrange(at...at, with: without(ids, [out[message][at]])) }
                        default: break
                        }
                    }
                }
                if card.was == EmailDraftCard.Words(subject: card.subject, body: card.body) { card.was = nil }
                out[now].append(.card(.email(card)))
            }
        }
        return out
    }

    private static func take(_ old: EmailDraftCard, into card: inout EmailDraftCard) {
        if card.was == nil { card.was = .init(subject: old.subject, body: old.body) }
        if card.threadID.isEmpty { card.threadID = old.threadID }
        if card.rowID == nil { card.rowID = old.rowID }
        if card.bcc.isEmpty { card.bcc = old.bcc }
        card.isReply = card.isReply || old.isReply
        // The change names addresses alone.
        let names = Dictionary((old.to + old.cc).map { (EmailDraftCard.split($0).address.lowercased(), $0) }, uniquingKeysWith: { a, _ in a })
        func named(_ list: [String]) -> [String] { list.map { names[EmailDraftCard.split($0).address.lowercased()] ?? $0 } }
        card.to = named(card.to)
        card.cc = named(card.cc)
    }

    private static func without(_ ids: Set<String>, _ pieces: [ChatPiece]) -> [ChatPiece] {
        pieces.compactMap { piece in
            switch piece {
            case .card(.email(let card)) where card.answers(to: ids): return nil
            case .card(.drafts(let refs)):
                let left = refs.filter { !ids.contains($0.id) && $0.mailboxID.map(ids.contains) != true }
                return left.isEmpty ? nil : .card(.drafts(left))
            default: return piece
            }
        }
    }

    private static func people(_ card: EmailDraftCard) -> Set<String> { Set(card.recipients.map { $0.address.lowercased() }) }

    private static func card(_ name: String, _ input: [String: Any], _ output: [String: Any]) -> ChatCard? {
        switch name {
        case "create_email_draft":
            guard output["success"] as? Bool == true, let draft = output["draft_id"] as? String, let thread = output["thread_id"] as? String else { return nil }
            return .email(EmailDraftCard(draftID: draft, threadID: thread, subject: output["subject"] as? String ?? input["subject"] as? String ?? "",
                                         to: strings(input["to"]), cc: strings(input["cc"]), bcc: strings(input["bcc"]),
                                         body: input["body"] as? String ?? "", isReply: output["is_reply"] as? Bool ?? false,
                                         replaces: (input["previous_draft_id"] as? String).flatMap { $0.isEmpty ? nil : $0 }))
        case "revise_email_draft":
            let row = output["draft_row_id"] as? String
            guard output["success"] as? Bool == true, let body = input["body"] as? String, let old = input["draft_id"] as? String, let id = output["draft_id"] as? String ?? row else { return nil }
            return .email(EmailDraftCard(draftID: id, threadID: "", subject: output["subject"] as? String ?? input["subject"] as? String ?? "",
                                         to: strings(output["to"] ?? input["to"]), cc: strings(output["cc"] ?? input["cc"]), bcc: [], body: body, isReply: false, rowID: row, replaces: old))
        case "get_email_drafts":
            guard output["success"] as? Bool == true else { return nil }
            var refs = (output["drafts"] as? [[String: Any]] ?? []).compactMap { draft -> DraftRef? in
                guard let id = draft["id"] as? String, ["pending_review", "edited"].contains(draft["status"] as? String ?? "pending_review") else { return nil }
                return DraftRef(id: id, mailboxID: draft["provider_draft_id"] as? String,
                                words: (draft["body_text"] as? String).map { .init(subject: "", body: $0) })
            }
            // A saved chat keeps the ids and not the mail.
            if refs.isEmpty { refs = strings(output["draft_ids"]).map { DraftRef(id: $0) } }
            return refs.isEmpty ? nil : .drafts(refs)
        case "show":
            guard output["success"] as? Bool == true, let spec = output["card"] as? [String: Any] else { return nil }
            let items = output["items"] as? [[String: Any]] ?? (output["item"] as? [String: Any]).map { [$0] } ?? []
            let rows = items.enumerated().map { index, item in
                ListCard.Row(id: item["id"] as? String ?? "\(index)", title: label(item), detail: detail(item))
            }
            return .list(ListCard(kind: spec["kind"] as? String ?? input["kind"] as? String ?? "list",
                                  entity: spec["entity_type"] as? String ?? input["entity_type"] as? String,
                                  title: spec["title"] as? String ?? input["title"] as? String ?? "",
                                  rows: rows, count: output["count"] as? Int ?? rows.count))
        default:
            // A held call. Never a connected app's own tool, whose result is that app's words.
            guard !name.hasPrefix("mcp__"), let id = output["approval_id"] as? String, UUID(uuidString: id) != nil,
                  output["code"] as? String == "APPROVAL_REQUIRED" || output["status"] as? String == "approval_requested" || output["awaiting_approval"] as? Bool == true
            else { return nil }
            return .approval(id: id, message: output["message"] as? String ?? "This needs your yes.")
        }
    }

    private static func strings(_ value: Any?) -> [String] {
        if let list = value as? [String] { return list }
        if let one = value as? String { return one.split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) } }
        return []
    }

    private static func label(_ item: [String: Any]) -> String {
        for key in ["title", "name", "full_name", "subject", "label", "identifier"] {
            if let text = item[key] as? String, !text.isEmpty { return text }
        }
        return "Untitled"
    }

    private static func detail(_ item: [String: Any]) -> String? {
        for key in ["workflow_state", "status_name", "status", "company", "from", "from_name", "email", "location", "stage", "description"] {
            if let text = item[key] as? String, !text.isEmpty { return text }
        }
        return nil
    }
}
