import Foundation

/// Words in lower case, without punctuation: what two sentences are compared by.
func spokenWords(_ text: String) -> [String] {
    text.lowercased()
        .replacingOccurrences(of: "’", with: "'")
        .split { !($0.isLetter || $0.isNumber || $0 == "'") }
        .map { $0.replacingOccurrences(of: "'", with: "") }
        .filter { !$0.isEmpty }
}

/// Takes a reply while it is still being written, and gives back each sentence once it is whole,
/// ready to be said: no markdown, no links, nothing from inside code or a table.
/// The website reads replies aloud by the same idea (web/src/lib/read-aloud/sentence-stream.ts).
struct SentenceStream {
    private var given = 0

    /// The reply's whole text so far → the sentences finished since the last call.
    mutating func push(_ text: String) -> [String] { take(text, final: false) }

    /// The reply is over: whatever is left.
    mutating func finish(_ text: String) -> [String] { take(text, final: true) }

    private mutating func take(_ text: String, final: Bool) -> [String] {
        let all = Self.sentences(text, final: final)
        guard all.count > given else { return [] }
        defer { given = all.count }
        return Array(all[given...])
    }

    static func sentences(_ text: String, final: Bool) -> [String] {
        var out: [String] = []
        var inCode = false
        let lines = text.components(separatedBy: "\n")
        for (index, raw) in lines.enumerated() {
            let whole = final || index < lines.count - 1
            let line = raw.trimmingCharacters(in: .whitespaces)
            if line.hasPrefix("```") { inCode.toggle(); continue }
            if inCode || line.isEmpty || line.hasPrefix("|") { continue }
            // A line that may still turn into a table or a fence waits for its end.
            if !whole, line.hasPrefix("`") { continue }
            let parts = split(plain(line, whole: whole))
            // The last sentence of a line still being written may go on.
            out += whole ? parts : Array(parts.dropLast())
        }
        return out
    }

    /// The line as it is said.
    private static func plain(_ line: String, whole: Bool) -> String {
        var s = line
        if !whole {
            // An unfinished link or bold mark at the end would change what comes before it.
            for open in ["[", "<", "**", "`"] {
                if let at = s.range(of: open, options: .backwards) {
                    let closed = s[at.upperBound...]
                    let done = switch open {
                    case "[": closed.contains(")")
                    case "<": closed.contains(">")
                    default: s.components(separatedBy: open).count % 2 == 1
                    }
                    if !done { s = String(s[..<at.lowerBound]) }
                }
            }
        }
        let rules: [(String, String)] = [
            (#"^#{1,6}\s+"#, ""), (#"^>\s?"#, ""), (#"^[-*+]\s+(\[[ xX]\]\s+)?"#, ""), (#"^\d+[.)]\s+"#, ""),
            (#"!\[[^\]]*\]\([^)]*\)"#, ""), (#"\[([^\]]+)\]\([^)]*\)"#, "$1"), (#"<[^>]*>"#, ""),
            (#"https?://\S+"#, "the link"), (#"[*_~`]+"#, ""), (#"\s+"#, " "),
        ]
        for (pattern, with) in rules { s = s.replacingOccurrences(of: pattern, with: with, options: .regularExpression) }
        return s.trimmingCharacters(in: .whitespaces)
    }

    private static let shortForms: Set<String> = ["mr", "mrs", "ms", "dr", "st", "vs", "no", "eg", "ie", "etc", "jr", "sr", "inc", "ltd", "approx", "am", "pm"]

    private static func split(_ line: String) -> [String] {
        var out: [String] = []
        var current = ""
        let chars = Array(line)
        for (i, c) in chars.enumerated() {
            current.append(c)
            guard ".!?…".contains(c) else { continue }
            let next = i + 1 < chars.count ? chars[i + 1] : " "
            guard next == " " || (")\"”’'".contains(next)) else { continue }
            if c == ".", let word = current.dropLast().split(separator: " ").last?.lowercased().filter(\.isLetter) {
                if shortForms.contains(word) || (word.count == 1 && word != "i") { continue }
            }
            if next != " " { continue }
            out.append(current.trimmingCharacters(in: .whitespaces))
            current = ""
        }
        let rest = current.trimmingCharacters(in: .whitespaces)
        if !rest.isEmpty { out.append(rest) }
        return out.filter { $0.contains { $0.isLetter || $0.isNumber } }
    }
}

/// What the agent has just said out loud, to tell its own voice coming back through the microphone
/// from the person's. The website's rule (web/src/lib/voice/wake-word.ts, isEchoOf).
struct EchoGuard {
    static let kept = 4
    static let seconds: TimeInterval = 15
    static let overlap = 0.7
    /// How long after it stops talking its voice can still come back.
    static let after: TimeInterval = 1
    private var said: [(words: [String], at: Date)] = []
    /// When it stopped talking; nil while it talks.
    private var quietAt: Date?

    /// It has said everything it had to say.
    mutating func quiet(at: Date = Date()) { quietAt = at }

    mutating func note(_ sentence: String, at: Date = Date()) {
        let words = spokenWords(sentence)
        guard !words.isEmpty else { return }
        quietAt = nil
        said.append((words, at))
        said = said.suffix(Self.kept)
    }

    func isEcho(_ heard: String, at: Date = Date()) -> Bool {
        if let quietAt, at.timeIntervalSince(quietAt) > Self.after { return false }
        let words = spokenWords(heard)
        let recent = said.filter { at.timeIntervalSince($0.at) <= Self.seconds }.map(\.words)
        guard !words.isEmpty, !recent.isEmpty else { return false }
        let inOrder = " \(words.joined(separator: " ")) "
        let lastTwo = " \(recent.suffix(2).joined().joined(separator: " ")) "
        if lastTwo.contains(inOrder) { return true }
        return recent.contains { sentence in
            if " \(sentence.joined(separator: " ")) ".contains(inOrder) { return true }
            let shared = words.filter(sentence.contains).count
            return Double(shared) / Double(words.count) >= Self.overlap
        }
    }
}

/// When the person has finished what they were saying: some words, then this much quiet.
struct TurnEnd {
    /// The website's setting for a call: shorter ones cut people off in the middle of a thought.
    static let pause: TimeInterval = 1.2
    private var words = ""
    private var changedAt: Date?

    /// What has been heard so far in this turn.
    mutating func heard(_ text: String, at: Date = Date()) {
        guard text != words else { return }
        words = text
        changedAt = at
    }

    mutating func reset() {
        words = ""
        changedAt = nil
    }

    func isOver(at: Date = Date()) -> Bool {
        guard let changedAt, !spokenWords(words).isEmpty else { return false }
        return at.timeIntervalSince(changedAt) >= Self.pause
    }
}
