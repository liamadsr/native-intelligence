import Foundation

/// The message the person is answering, and the words of it they mean. It waits over the message box,
/// goes with their next words, and stands above those words from then on.
/// The website's own form (web/src/lib/chat/message-reply.ts), which the server checks again.
struct MessageReply: Codable, Equatable {
    /// The message's id as the server has it. One that was written on the website may not be a UUID.
    let messageId: String
    /// Whose it was: `assistant` or `user`.
    let role: String
    let quote: String
    /// The words are a piece of the message, not all of it.
    let part: Bool
    /// The person picked these words themselves.
    var selected: Bool?

    static let most = 600

    init?(messageId: String, role: String = "assistant", quote: String, part: Bool, selected: Bool = false) {
        let words = Self.clip(quote)
        guard !words.isEmpty, Self.id.test(messageId), ["assistant", "user"].contains(role) else { return nil }
        self.messageId = messageId
        self.role = role
        self.quote = words
        self.part = part
        self.selected = selected ? true : nil
    }

    /// From a saved message's `metadata.replyTo`.
    init?(_ json: Any?) {
        guard let json = json as? [String: Any], let id = json["messageId"] as? String, let role = json["role"] as? String, let quote = json["quote"] as? String else { return nil }
        self.init(messageId: id, role: role, quote: quote, part: json["part"] as? Bool ?? false, selected: json["selected"] as? Bool ?? false)
    }

    private static let id = Pattern(#"^[A-Za-z0-9_\-:.]{1,200}$"#)

    var json: [String: Any] {
        var out: [String: Any] = ["messageId": messageId, "role": role, "quote": quote, "part": part]
        if selected == true { out["selected"] = true }
        return out
    }

    /// The line the agent reads with the person's words. It never shows in the conversation.
    var note: String {
        let whose = role == "assistant" ? "your" : "my own"
        return "[Replying to \(part ? "this part of \(whose) earlier message" : "\(whose) earlier message"): \(Self.quoted(quote))]"
    }

    /// As JSON writes it, so the quote's own line breaks and quotation marks can't end the line.
    static func quoted(_ words: String) -> String {
        let encoder = JSONEncoder()
        encoder.outputFormatting = .withoutEscapingSlashes
        return (try? encoder.encode(words)).map { String(decoding: $0, as: UTF8.self) } ?? "\"\""
    }

    static func clip(_ text: String, _ most: Int = most) -> String {
        let lines = text.replacingOccurrences(of: "\r\n", with: "\n").components(separatedBy: "\n")
            .map { $0.split(whereSeparator: \.isWhitespace).joined(separator: " ") }
        let tidy = Pattern(#"\n{3,}"#).replace(lines.joined(separator: "\n"), "\n\n").trimmed
        return tidy.count > most ? String(tidy.prefix(most - 1)).trimmedEnd + "…" : tidy
    }

    /// An answer's words without their markdown: what a quote shows.
    static func plain(_ markdown: String, _ most: Int = most) -> String {
        let words = clip(sentences(markdown).joined(separator: " "), most)
        return words.isEmpty ? clip(ChatReplyText.strippingComments(markdown), most) : words
    }

    /// The sentences the person can pick from.
    static func sentences(_ markdown: String) -> [String] { SentenceStream.sentences(ChatReplyText.strippingComments(markdown), final: true) }
}
