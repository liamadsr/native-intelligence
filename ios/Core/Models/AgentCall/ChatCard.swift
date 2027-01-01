import Foundation

/// Something in the conversation that is more than words: what one of the agent's tools gave back.
/// Read from the message's own parts, live and in a saved chat alike.
enum ChatCard: Equatable {
    case email(EmailDraftCard)
    /// Drafts that already wait, by their lasting ids. Each is read from the server when it is shown.
    case drafts([DraftRef])
    case list(ListCard)
    /// One thing from the business. What it says is read from the server when it is shown.
    case record(RecordCard)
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

/// What a card, or a line of one, is about.
enum RecordKind: String {
    case person, company, deal, todo, meeting, recording, project, document, spreadsheet, file, message, agent, change, website, outreach, search
    /// An email: a line in a list, never a card of its own.
    case email

    /// The website's name for a kind of record → the phone's.
    init?(entity: String?) {
        switch entity {
        case "contact": self = .person
        case "company": self = .company
        case "deal": self = .deal
        case "action": self = .todo
        case "capture": self = .recording
        case "project": self = .project
        case "document": self = .document
        case "spreadsheet": self = .spreadsheet
        case "sequence": self = .outreach
        default: return nil
        }
    }

    /// What it is called where several kinds stand together.
    var word: String {
        switch self {
        case .person: "Contact"
        case .company: "Company"
        case .deal: "Deal"
        case .todo: "To-do"
        case .meeting: "Meeting"
        case .recording: "Recording"
        case .project: "Project"
        case .document: "Document"
        case .spreadsheet: "Spreadsheet"
        case .file: "File"
        case .message: "Message"
        case .agent: "Agent"
        case .change: "Change to your website"
        case .website: "Website"
        case .outreach: "Outreach"
        case .search: "On Google"
        case .email: "Email"
        }
    }
}

/// One thing the agent is talking about.
struct RecordCard: Equatable {
    let kind: RecordKind
    let id: String
    let title: String
    /// A meeting's start: the calendar is read by month.
    var start: String?
    /// What it is inside of, where it can't be read without: a search's tracker.
    var parent: String?
}

/// A list, a day or a page the agent put in the chat: its title and its first rows.
struct ListCard: Equatable {
    struct Row: Equatable, Identifiable {
        let id: String
        let title: String
        var detail: String?
        var kind: RecordKind?
        var start: String?
    }

    let title: String
    let rows: [Row]
    let count: Int

    /// What it is a list of, when its rows are all of one kind.
    var kind: RecordKind? {
        guard let first = rows.first?.kind, rows.allSatisfy({ $0.kind == first }) else { return nil }
        return first
    }
    /// Different kinds together: each line then says what it is.
    var isMixed: Bool { Set(rows.map(\.kind)).count > 1 }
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
    /// What was only looked up gets a card too, once the answer is `whole`.
    static func from(_ parts: [[String: Any]], whole: Bool = true) -> [ChatPiece] {
        var pieces: [ChatPiece] = []
        var lookedUp: [RecordCard] = []
        for part in parts {
            switch part["type"] as? String {
            case "text":
                let text = (part["text"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                if !text.isEmpty { pieces.append(.text(text)) }
            case let type? where type == "dynamic-tool" || type.hasPrefix("tool-"):
                guard part["state"] as? String == "output-available" else { continue }
                let name = part["toolName"] as? String ?? String(type.dropFirst("tool-".count))
                if let record = looked(name, part["input"] as? [String: Any] ?? [:], part["output"] as? [String: Any] ?? [:]), !lookedUp.contains(where: { $0.kind == record.kind && $0.id == record.id }) { lookedUp.append(record) }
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
        pieces = together(pieces)
        // The agent can't put these up itself. One alone is what the answer is about; several, or one on the
        // way to another card, were only looked at.
        if whole, lookedUp.count == 1, !pieces.contains(where: { if case .card = $0 { true } else { false } }) { pieces.append(.card(.record(lookedUp[0]))) }
        return settled([pieces])[0]
    }

    /// Two or more records put up one after the other share one card.
    private static func together(_ pieces: [ChatPiece]) -> [ChatPiece] {
        var out: [ChatPiece] = [], run: [RecordCard] = []
        func close() {
            if run.count == 1 { out.append(.card(.record(run[0]))) }
            else if !run.isEmpty {
                let rows = run.map { ListCard.Row(id: $0.id, title: $0.title, kind: $0.kind, start: $0.start) }
                out.append(.card(.list(ListCard(title: "", rows: rows, count: rows.count))))
            }
            run = []
        }
        for piece in pieces {
            if case .card(.record(let record)) = piece {
                if !run.contains(where: { $0.kind == record.kind && $0.id == record.id }) { run.append(record) }
            } else { close(); out.append(piece) }
        }
        close()
        return out
    }

    /// The one thing a lookup was about, of the kinds the agent has no way to put up.
    /// By the id it asked with: a saved chat may keep nothing else.
    private static func looked(_ name: String, _ input: [String: Any], _ output: [String: Any]) -> RecordCard? {
        guard output["success"] as? Bool == true else { return nil }
        func id(_ key: String) -> String? { (input[key] as? String)?.trimmingCharacters(in: .whitespaces).lowercased() }
        switch name {
        case "get_deal": return id("deal_id").map { RecordCard(kind: .deal, id: $0, title: "") }
        case "read_team_chat_message": return id("message_id").map { RecordCard(kind: .message, id: $0, title: "") }
        case "get_sequence": return id("sequence_id").map { RecordCard(kind: .outreach, id: $0, title: "") }
        case "get_rank_history":
            guard let word = id("keyword_id"), let tracker = id("tracker_id") else { return nil }
            return RecordCard(kind: .search, id: word, title: "", parent: tracker)
        case "list_attachments":
            guard let all = output["attachments"] as? [[String: Any]], all.count == 1, let file = all[0]["id"] as? String else { return nil }
            return RecordCard(kind: .file, id: file, title: all[0]["file_name"] as? String ?? "")
        case "list_bot_work":
            guard let bot = output["bot"] as? [String: Any], let found = bot["bot_id"] as? String, UUID(uuidString: found) != nil else { return nil }
            return RecordCard(kind: .agent, id: found, title: bot["name"] as? String ?? "")
        case "change_website", "undo_website_change":
            // Without one, the page's words were only read.
            return (output["change_id"] as? String).map { RecordCard(kind: .change, id: $0, title: "") }
        case "get_google_analytics_traffic_acquisition", "get_google_analytics_page_performance", "get_google_analytics_organic_overview":
            return RecordCard(kind: .website, id: "", title: "")
        default: return nil
        }
    }

    /// What `show` put up. One thing gets its own card, however it was asked for.
    private static func shown(_ input: [String: Any], _ output: [String: Any]) -> ChatCard? {
        guard output["success"] as? Bool == true, let spec = output["card"] as? [String: Any] else { return nil }
        let page = spec["kind"] as? String ?? input["kind"] as? String ?? "list"
        let title = spec["title"] as? String ?? input["title"] as? String ?? ""
        if let target = spec["target"] as? [String: Any], let id = target["id"] as? String {
            let name = target["label"] as? String ?? title
            switch (page, target["type"] as? String) {
            case ("pipelines", "data_row"): return .record(RecordCard(kind: .deal, id: id, title: name))
            case ("spreadsheets", "spreadsheet"): return .record(RecordCard(kind: .spreadsheet, id: id, title: name))
            case ("sequences", "sequence"): return .record(RecordCard(kind: .outreach, id: id, title: name))
            default: break
            }
        }
        let record = spec["record"] as? [String: Any]
        let kind: RecordKind? = switch page {
        case "record": RecordKind(entity: record?["type"] as? String)
        case "calendar": .meeting
        case "mail": .email
        // Without a place in it, that page lists the pipelines themselves.
        case "pipelines": spec["target"] == nil ? nil : .deal
        case "spreadsheets": .spreadsheet
        case "sequences": spec["target"] == nil ? .outreach : nil
        default: RecordKind(entity: spec["entity_type"] as? String ?? input["entity_type"] as? String)
        }
        let items = output["items"] as? [[String: Any]] ?? (output["item"] as? [String: Any]).map { [$0] } ?? []
        let rows = items.enumerated().map { index, item in
            ListCard.Row(id: item["id"] as? String ?? item["thread_id"] as? String ?? "\(index)", title: label(item), detail: detail(item), kind: kind, start: item["start"] as? String)
        }
        let count = output["count"] as? Int ?? rows.count
        if let kind, kind != .email, count == 1, rows.count == 1 {
            return .record(RecordCard(kind: kind, id: rows[0].id, title: rows[0].title, start: rows[0].start))
        }
        return .list(ListCard(title: title, rows: rows, count: count))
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
        case "show": return shown(input, output)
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
