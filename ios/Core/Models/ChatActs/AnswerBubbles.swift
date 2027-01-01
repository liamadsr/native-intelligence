import Foundation

/// One thing of an answer that can be held, swiped and reacted to. The phone folds long answers its own
/// way, so each knows the places the website counts for it.
struct AnswerBubble: Equatable {
    enum Shape: Equatable { case words, long(LongAnswer) }
    let shape: Shape
    let words: String
    /// The website's bubbles it stands for. None where the website has folded these words away: no emoji goes there.
    let places: [Int]
    /// Where a new reaction goes: the question at the end, where there is one.
    var place: Int? { places.last }

    /// An answer's pieces of words, each with what the phone draws for it.
    static func of(_ texts: [String], asked: String?) -> [[AnswerBubble]] {
        var next = 0
        return texts.map { text in
            let web = ReplySplit.bubbles(text)
            let places = Array(next..<(next + web.count))
            next += web.count
            let shown = ChatReplyText.strippingComments(text).trimmed
            guard !shown.isEmpty else { return [] }
            guard let long = LongAnswer(shown, asked: asked) else { return [AnswerBubble(shape: .words, words: shown, places: places)] }
            guard let opening = long.opening else { return [AnswerBubble(shape: .long(long), words: long.rest, places: places)] }
            // Two on the website too: the first line, and the question, which is in the phone's long part.
            return [AnswerBubble(shape: .words, words: opening, places: Array(places.prefix(1))),
                    AnswerBubble(shape: .long(long), words: long.rest, places: Array(places.dropFirst()))]
        }
    }
}

/// Whether the last message can still be taken back: until the agent says a word, or starts on something
/// that changes anything. Looking things up changes nothing.
enum TakeBack {
    static func isOpen(words: String?, tools: [String]) -> Bool { (words ?? "").trimmed.isEmpty && tools.allSatisfy(looks) }

    private static let looking: Set<String> = ["get", "list", "search", "find", "read", "show", "query", "recall", "traverse", "look"]
    private static let also: Set<String> = ["web_search", "deep_search", "load_skill"]

    static func looks(_ tool: String) -> Bool {
        let name = tool.lowercased().replacingOccurrences(of: "-", with: "_")
        let own = name.hasPrefix("ni_") ? String(name.dropFirst(3)) : name
        return also.contains(own) || looking.contains(String(own.prefix { $0 != "_" }))
    }
}
