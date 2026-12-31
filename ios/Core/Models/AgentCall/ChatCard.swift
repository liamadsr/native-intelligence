import Foundation

/// Something in the conversation that is more than words: what one of the agent's tools gave back.
/// Read from the message's own parts, live and in a saved chat alike.
enum ChatCard: Equatable {
    case email(EmailDraftCard)
    case list(ListCard)
    /// Held until the person says yes: the approval's id. The card itself is read from the server.
    case approval(id: String, message: String)
}

struct EmailDraftCard: Equatable {
    let draftID: String
    let threadID: String
    let subject: String
    let to: [String]
    let cc: [String]
    let bcc: [String]
    let body: String
    let isReply: Bool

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

enum ChatPieces {
    /// A message's parts → what the phone shows. Only the last version of a draft is kept: each
    /// rewrite takes the place of the one before it, as on the website.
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
                if let card = card(name, part["input"] as? [String: Any] ?? [:], part["output"] as? [String: Any] ?? [:]) {
                    if case .email = card { pieces.removeAll { if case .card(.email) = $0 { true } else { false } } }
                    pieces.append(.card(card))
                }
            default: break
            }
        }
        return pieces
    }

    private static func card(_ name: String, _ input: [String: Any], _ output: [String: Any]) -> ChatCard? {
        switch name {
        case "create_email_draft":
            guard output["success"] as? Bool == true, let draft = output["draft_id"] as? String, let thread = output["thread_id"] as? String else { return nil }
            return .email(EmailDraftCard(draftID: draft, threadID: thread, subject: output["subject"] as? String ?? input["subject"] as? String ?? "",
                                         to: strings(input["to"]), cc: strings(input["cc"]), bcc: strings(input["bcc"]),
                                         body: input["body"] as? String ?? "", isReply: output["is_reply"] as? Bool ?? false))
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
