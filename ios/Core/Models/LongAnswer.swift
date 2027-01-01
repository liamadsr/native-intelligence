import Foundation

/// An answer too long to read in the conversation: it shows its start there, and opens on a page of its own.
struct LongAnswer: Hashable {
    let title: String
    /// What stays in the conversation as ordinary words, when the answer begins with a line or two of its own.
    let opening: String?
    /// The rest, as markdown.
    let rest: String

    /// About how many characters fit on a line of the conversation, and how many lines it takes to be long.
    private static let width = 38
    private static let most = 18

    static func lines(_ text: String) -> Int {
        text.components(separatedBy: "\n").reduce(0) { $0 + max($1.trimmingCharacters(in: .whitespaces).isEmpty ? 0 : 1, ($1.count + width - 1) / width) }
    }

    /// - Parameter asked: what the person asked for, the title when the answer has none.
    init?(_ text: String, asked: String?) {
        let whole = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard Self.lines(whole) > Self.most else { return nil }
        var blocks = whole.components(separatedBy: "\n\n").filter { !$0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
        var opening: String?
        if blocks.count > 1, Self.isWords(blocks[0]), Self.lines(blocks[0]) <= 4 { opening = blocks.removeFirst() }
        var title: String?
        let first = blocks[0].components(separatedBy: "\n")
        // One heading over everything is the title; one of several is a part's.
        if let level = Self.level(first[0]), !blocks.dropFirst().contains(where: { Self.level($0).map { $0 <= level } ?? false }),
           !first.dropFirst().contains(where: { Self.level($0).map { $0 <= level } ?? false }) {
            title = first[0].drop { $0 == "#" }.trimmingCharacters(in: CharacterSet(charactersIn: " *_"))
            let left = first.dropFirst().joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
            if left.isEmpty { blocks.removeFirst() } else { blocks[0] = left }
        }
        guard !blocks.isEmpty else { return nil }
        self.opening = opening
        rest = blocks.joined(separator: "\n\n")
        let words = (asked ?? "").components(separatedBy: "\n")[0].trimmingCharacters(in: .whitespacesAndNewlines)
        self.title = title ?? (words.isEmpty ? "The answer" : words.count > 80 ? words.prefix(78).trimmingCharacters(in: .whitespaces) + "…" : words)
    }

    /// Plain words, not a heading, a list, a table, a quote or code.
    private static func isWords(_ block: String) -> Bool {
        let line = block.trimmingCharacters(in: .whitespaces)
        return !["#", "- ", "* ", "+ ", "|", ">", "```", "![", "**"].contains(where: line.hasPrefix) && line.range(of: #"^\d+[.)] "#, options: .regularExpression) == nil
    }

    private static func level(_ line: String) -> Int? {
        let marks = line.prefix { $0 == "#" }.count
        return (1...6).contains(marks) && line.dropFirst(marks).first == " " ? marks : nil
    }
}
