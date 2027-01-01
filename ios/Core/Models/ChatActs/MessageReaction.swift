import Foundation

/// One emoji on one of the agent's bubbles, and what it says to the agent.
/// The rules are the website's (web/src/lib/chat/message-reactions.ts).
struct MessageReaction: Equatable {
    let emoji: String
    let at: Date

    /// The six at hand, and the rest.
    static let quick = ["👍", "👎", "❤️", "🎉", "👀", "🚀"]
    static let all = quick + ["✅", "❌", "🙏", "😂", "🔥", "💯", "👏", "🙌", "💪", "🤝", "😍", "😊", "😮", "😢", "😅", "🤔", "❓", "⭐️", "💡", "📌", "⚡️", "☕️", "🌷", "🚚"]

    /// What the website counts bubbles by now (REPLY_FOLD_RULE).
    static let rule = 2
    /// How long a yes waits, so it can be taken back.
    static let pause: TimeInterval = 2.5
    /// The waits before another try, where the answer isn’t saved yet.
    static let retries: [TimeInterval] = [1.2, 2.5, 5]
    static let excerptMost = 200

    enum Meaning: Equatable { case yes, no, confused, other }

    static func meaning(_ emoji: String) -> Meaning {
        let base = String(String.UnicodeScalarView(emoji.unicodeScalars.filter { !(0x1F3FB...0x1F3FF).contains($0.value) && $0.value != 0xFE0F && $0.value != 0xFE0E }))
        if ["👍", "✅", "✔", "☑", "🚀", "👌", "💯", "🙌", "🆗", "🤝", "💪", "⚡"].contains(base) { return .yes }
        if ["👎", "❌", "✖", "🛑", "🙅", "🚫", "⛔"].contains(base) { return .no }
        if ["❓", "❔", "🤔", "😕", "🤨", "😵‍💫", "🧐"].contains(base) { return .confused }
        return .other
    }

    /// Whether the words end by asking something: what makes a thumb up a yes.
    static func asks(_ text: String) -> Bool {
        guard let last = text.components(separatedBy: "\n").map(\.trimmed).last(where: { !$0.isEmpty }) else { return false }
        return Pattern(#"[*_`~"'”’)\]\s]+$"#).replace(Pattern(#"[\p{Extended_Pictographic}\x{FE0F}\x{200D}]"#).replace(last, ""), "").hasSuffix("?")
    }

    /// Whether it is an answer, and the agent goes on from it, rather than something it hears with the next words.
    static func answers(_ emoji: String, newest: Bool, asked: Bool) -> Bool {
        switch meaning(emoji) {
        case .confused: true
        case .yes, .no: newest && asked
        case .other: false
        }
    }

    /// What the person is told it will be taken for.
    static func taken(_ emoji: String, by agent: String) -> String {
        switch meaning(emoji) {
        case .no: "\(agent) takes this as a no"
        case .confused: "\(agent) will say it more plainly"
        default: "\(agent) takes this as a yes"
        }
    }

    /// The words an answer by emoji goes with. They are for the agent, and never show.
    static func words(_ emoji: String, excerpt: String, asked: Bool) -> String {
        let says = switch meaning(emoji) {
        case .yes: asked ? "yes, go ahead" : "OK, got it"
        case .no: asked ? "no, don't" : "not right, or not what they wanted"
        case .confused: "they don't follow"
        case .other: "read it as a person would"
        }
        return "[Reaction, no words: I reacted \(emoji) (\(says)) to \(asked ? "your message, which asked me something" : "your message"): \(MessageReply.quoted(excerpt))]"
    }

    /// A message's reactions, by the place of the bubble.
    static func read(_ metadata: Any?) -> [Int: MessageReaction] {
        guard let all = (metadata as? [String: Any])?["reactions"] as? [String: Any] else { return [:] }
        var out: [Int: MessageReaction] = [:]
        for (key, value) in all {
            guard let place = Int(key), (0..<50).contains(place), let value = value as? [String: Any],
                  let emoji = value["emoji"] as? String, emoji.count == 1, let at = (value["at"] as? String).flatMap(date) else { continue }
            out[place] = MessageReaction(emoji: emoji, at: at)
        }
        return out
    }

    static func date(_ text: String) -> Date? {
        (try? Date(text, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true))) ?? (try? Date(text, strategy: .iso8601))
    }

    static func stamp(_ date: Date) -> String { date.formatted(Date.ISO8601FormatStyle(includingFractionalSeconds: true)) }

    /// A reaction as it goes with the person's next words.
    struct Note: Equatable {
        let emoji: String, excerpt: String, asked: Bool, at: Date
        var json: [String: Any] { ["emoji": emoji, "excerpt": excerpt, "asked": asked, "at": MessageReaction.stamp(at)] }
    }

    /// The reactions the agent hasn't heard of: the newest eight, oldest first.
    static func notes(_ messages: [(bubbles: [String], reactions: [Int: MessageReaction])], since: Date?) -> [Note] {
        messages.flatMap { message in
            message.reactions.compactMap { place, reaction -> Note? in
                guard message.bubbles.indices.contains(place), since.map({ reaction.at > $0 }) ?? true else { return nil }
                let words = message.bubbles[place]
                let excerpt = oneLine(words)
                return excerpt.isEmpty ? nil : Note(emoji: reaction.emoji, excerpt: excerpt, asked: asks(words), at: reaction.at)
            }
        }
        .sorted { $0.at < $1.at }.suffix(8).map(\.self)
    }

    static func oneLine(_ words: String) -> String { MessageReply.plain(words, excerptMost).replacingOccurrences(of: "\n", with: " ") }
}
