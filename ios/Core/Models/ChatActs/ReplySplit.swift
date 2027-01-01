import Foundation

/// Where the website cuts a long answer: its first line or two, the long part it folds away, and the
/// question at its end. A reaction is saved by the place of its bubble, so the phone has to count the
/// bubbles exactly as the website does. This is `web/src/lib/chat/split-long-reply.ts`, in Swift:
/// a change there needs the same change here, and `Tests/ChatActs/bubbles.json` made again.
enum ReplySplit {
    /// The bubbles of one piece of the agent's words, as the website draws them. None for a blank one,
    /// and none where all of it is folded away.
    static func bubbles(_ text: String) -> [String] {
        if let known = kept.object(forKey: text as NSString) { return known.words }
        let words = split(text)
        kept.setObject(Box(words), forKey: text as NSString)
        return words
    }

    private final class Box { let words: [String]; init(_ words: [String]) { self.words = words } }
    nonisolated(unsafe) private static let kept: NSCache<NSString, Box> = { let cache = NSCache<NSString, Box>(); cache.countLimit = 400; return cache }()

    private static let lineChars = 75, foldLines = 24, titledFoldLines = 12
    private static let leadMost = 400, tailMost = 300, boldTitleMost = 120

    private static let fence = Pattern(#"^\s*(`{3,}|~{3,})"#)
    private static let rule = Pattern(#"^\s*(?:(?:-\s*){3,}|(?:\*\s*){3,}|(?:_\s*){3,})$"#)
    private static let listItem = Pattern(#"^(\s*)(?:[-*+]|\d+[.)])\s+"#)
    private static let tableRow = Pattern(#"^\s*\|"#)
    private static let tableDivider = Pattern(#"^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$"#)
    private static let heading = Pattern(#"^\s{0,3}(#{1,6})\s+(\S[^\n]*)$"#)
    private static let boldLine = Pattern(#"^\s*(?:\*\*(?!\s)((?:[^*]|\*(?!\*))+)\*\*|__(?!\s)((?:[^_]|_(?!_))+)__)\s*:?\s*$"#)
    private static let mailHeader = Pattern(#"^\s*(?:\*\*|__)?(subject|to|from|cc|bcc|date)\s*:\s*(?:(?:\*\*|__)\s*)?(\S[^\n]*)$"#, .caseInsensitive)
    private static let asks = Pattern(#"[?？؟][*_~)"'”’\]\s\p{Extended_Pictographic}\x{FE0F}\x{200D}]*$"#)
    private static let sentenceBreak = Pattern(#"(?<=[.!?])\s+(?=["“A-Z])"#)
    private static let quoted = Pattern(#"^\s*>"#)
    private static let indented = Pattern(#"^\s{2,}"#)
    private static let startsWithSpace = Pattern(#"^\s"#)
    private static let link = Pattern(#"!?\[([^\[\]]*)\]\([^)\s]*(?:\s+"[^"]*")?\)"#)
    private static let quoteMarks = Pattern(#"^\s*(?:>\s?)+"#)
    private static let marks = Pattern(#"\*\*|__|`"#)
    private static let boldEnd = Pattern(#"(?:\*\*|__)$"#)

    private static func split(_ raw: String) -> [String] {
        let text = raw.replacingOccurrences(of: "\r\n", with: "\n")
        let blocks = blocks(of: text.trimmed)
        guard let first = blocks.first else { return [] }
        let (lead, rest) = takeLead(first)
        var middle = (rest.map { [$0] } ?? []) + blocks.dropFirst()
        guard let last = middle.last else { return [raw] }
        let (tail, left) = takeTail(last)
        if tail != nil { middle = middle.dropLast() + (left.map { $0.isEmpty ? [] : [$0] } ?? []) }
        middle = withoutEdgeRules(middle)
        let long = lines(in: middle.joined(separator: "\n\n")) > foldLines
        let ownPiece = takeTitle(middle).map { lines(in: $0.joined(separator: "\n\n")) >= titledFoldLines } ?? false
        guard long || ownPiece else { return [raw] }
        return [lead, tail].compactMap(\.self).filter { !$0.isEmpty }
    }

    // MARK: Lines and blocks

    private enum Code { case fence, code }

    /// Follows fences line by line: whether the line is part of a code block, its fences too.
    private struct FenceTracker {
        private var open: String?
        mutating func take(_ line: String) -> Code? {
            let mark = ReplySplit.fence.groups(line)?[1]
            guard let open else {
                guard let mark else { return nil }
                self.open = mark
                return .fence
            }
            if let mark, mark.first == open.first, mark.count >= open.count, line.trimmed == mark {
                self.open = nil
                return .fence
            }
            return .code
        }
    }

    private static func cut(_ text: String) -> [String] { text.components(separatedBy: "\n") }

    /// Parted by blank lines, never inside a fenced code block.
    private static func blocks(of text: String) -> [String] {
        var blocks: [String] = [], current: [String] = []
        var code = FenceTracker()
        for line in cut(text) {
            if code.take(line) == nil, line.trimmed.isEmpty {
                if !current.isEmpty { blocks.append(current.joined(separator: "\n")) }
                current = []
                continue
            }
            current.append(line)
        }
        if !current.isEmpty { blocks.append(current.joined(separator: "\n")) }
        return blocks
    }

    /// Each row of a table opening with its pipe: Markdown lets a table leave the outer ones out.
    private static func tabled(_ text: String) -> [String] {
        var code = FenceTracker()
        let lines = cut(text)
        let prose = lines.map { code.take($0) == nil }
        var inTable = false
        return lines.enumerated().map { i, line in
            let next = i + 1
            if !prose[i] || !line.contains("|") { inTable = false }
            else if next < lines.count, prose[next], lines[next].contains("|"), tableDivider.test(lines[next]) { inTable = true }
            return inTable && !tableRow.test(line) ? "| \(line)" : line
        }
    }

    private static func isStructure(_ line: String) -> Bool {
        heading.test(line) || listItem.test(line) || tableRow.test(line) || fence.test(line) || rule.test(line) || quoted.test(line)
    }

    private static func isTalk(_ block: String) -> Bool { !tabled(block).contains(where: isStructure) }

    private static func headingWords(_ text: String) -> String {
        var words = text.trimmedEnd
        while words.utf16.count > 1, words.hasSuffix("#") { words.removeLast() }
        return words.trimmedEnd
    }

    /// A line's words as they are read.
    private static func read(_ line: String) -> String {
        var s = quoteMarks.replace(link.replace(line, "$1"), "")
        if let found = heading.groups(s)?[2] { s = headingWords(found) }
        return marks.replace(listItem.replace(s, ""), "").trimmed
    }

    private static func wrapped(_ text: String) -> Int { max(1, (text.utf16.count + lineChars - 1) / lineChars) }

    /// How many lines it takes in the website's chat.
    private static func lines(in markdown: String) -> Int {
        var code = FenceTracker()
        var total = 0
        for line in tabled(ChatReplyText.strippingComments(markdown)) {
            switch code.take(line) {
            case .fence: continue
            case .code: total += wrapped(line)
            case nil:
                if line.trimmed.isEmpty || rule.test(line) { continue }
                if tableRow.test(line) {
                    if tableDivider.test(line) { continue }
                    total += wrapped(line.components(separatedBy: "|").map(read).filter { !$0.isEmpty }.joined(separator: "  "))
                } else { total += wrapped(read(line)) }
            }
        }
        return total
    }

    // MARK: Lead, tail and title

    private static func isWhole(_ s: String) -> Bool {
        s.components(separatedBy: "**").count % 2 == 1 && s.components(separatedBy: "`").count % 2 == 1
    }

    private static func takeLead(_ block: String) -> (lead: String?, rest: String?) {
        let all = cut(block)
        if isStructure(all[0]) || bold(all[0]) != nil || subject(block) != nil { return (nil, block) }
        let structure = tabled(block).enumerated().first { i, line in
            isStructure(line) || bold(line) != nil || subject(all[i...].joined(separator: "\n")) != nil
        }?.offset
        let talk = all[..<(structure ?? all.count)].joined(separator: "\n")
        let under = structure.map { [all[$0...].joined(separator: "\n")] } ?? []
        func after(_ rest: String) -> String? {
            let left = ((rest.isEmpty ? [] : [rest]) + under).joined(separator: "\n\n")
            return left.isEmpty ? nil : left
        }
        if talk.utf16.count <= leadMost { return (talk, after("")) }
        if let nl = talk.firstIndex(of: "\n"), talk[..<nl].utf16.count > 0, talk[..<nl].utf16.count <= leadMost {
            return (String(talk[..<nl]), after(String(talk[talk.index(after: nl)...])))
        }
        let opening = sentenceBreak.split(talk)[0]
        if opening.utf16.count < talk.utf16.count, opening.utf16.count <= leadMost, isWhole(opening) {
            return (opening, after(String(talk.dropFirst(opening.count)).trimmedStart))
        }
        return (talk, after(""))
    }

    private static func endsInCode(_ block: String) -> Bool {
        var code = FenceTracker()
        return cut(block).map { code.take($0) }.last! != nil
    }

    private static func endsInTalkLine(_ block: String) -> Bool {
        let last = tabled(block).last!
        return !endsInCode(block) && !isStructure(last) && !startsWithSpace.test(last)
    }

    private static func takeTail(_ block: String) -> (tail: String?, rest: String?) {
        if !asks.test(block) || endsInCode(block) { return (nil, block) }
        if !isTalk(block) {
            let all = cut(block)
            return endsInTalkLine(block) ? (all.last, all.dropLast().joined(separator: "\n")) : (nil, block)
        }
        if block.utf16.count <= tailMost { return (block, nil) }
        let question = sentenceBreak.split(block).last!
        if question.utf16.count < block.utf16.count, isWhole(question) { return (question, String(block.dropLast(question.count)).trimmedEnd) }
        return (block, nil)
    }

    private static func bold(_ line: String) -> String? {
        guard let found = boldLine.groups(line), let text = found[1] ?? found[2], !text.isEmpty, text.utf16.count <= boldTitleMost else { return nil }
        return text
    }

    /// An email's subject, where the block opens with its header lines, and the block without that line.
    private static func subject(_ block: String) -> (subject: String, rest: String)? {
        let all = cut(block)
        for (i, line) in all.enumerated() {
            guard let found = mailHeader.groups(line), let name = found[1], let value = found[2] else { return nil }
            if name.lowercased() == "subject" {
                return (boldEnd.replace(value.trimmedEnd, "").trimmedEnd, all.enumerated().filter { $0.offset != i }.map(\.element).joined(separator: "\n"))
            }
        }
        return nil
    }

    private static func isTitle(_ text: String) -> Bool {
        var words = read(text).filter { $0 != "*" && $0 != "_" }
        if words.hasSuffix(":") { words.removeLast() }
        return !words.trimmed.isEmpty
    }

    private static func prose(_ blocks: [String]) -> [String] {
        var code = FenceTracker()
        return blocks.flatMap(cut).filter { code.take($0) == nil }
    }

    /// What stands under the one title over all of it, where there is one.
    private static func takeTitle(_ blocks: [String]) -> [String]? {
        guard let first = blocks.first else { return nil }
        let others = Array(blocks.dropFirst())
        let parts = first.split(separator: "\n", maxSplits: 1, omittingEmptySubsequences: false).map(String.init)
        let line = parts[0]
        let under = parts.count > 1 ? [parts[1]] + others : others
        if let found = heading.groups(line), let hashes = found[1], let words = found[2] {
            let below = prose(under).compactMap { heading.groups($0)?[1]?.count }
            return isTitle(headingWords(words)) && !below.contains { $0 <= hashes.count } ? under : nil
        }
        if let mail = subject(first) {
            let rest = (mail.rest.isEmpty ? [] : [mail.rest]) + others
            return isTitle(mail.subject) && !rest.contains { subject($0) != nil } ? rest : nil
        }
        if let words = bold(line) { return isTitle(words) && !prose(under).contains { bold($0) != nil } ? under : nil }
        return nil
    }

    private static func withoutEdgeRules(_ blocks: [String]) -> [String] {
        var out = blocks[...]
        while let first = out.first, rule.test(first) { out.removeFirst() }
        while let last = out.last, rule.test(last) { out.removeLast() }
        return Array(out)
    }
}

/// A regular expression, kept ready.
struct Pattern: @unchecked Sendable {
    private let made: NSRegularExpression

    init(_ pattern: String, _ options: NSRegularExpression.Options = []) { made = try! NSRegularExpression(pattern: pattern, options: options) }

    private func all(_ text: String) -> NSRange { NSRange(location: 0, length: (text as NSString).length) }
    func test(_ text: String) -> Bool { made.firstMatch(in: text, range: all(text)) != nil }

    func groups(_ text: String) -> [String?]? {
        guard let match = made.firstMatch(in: text, range: all(text)) else { return nil }
        return (0..<match.numberOfRanges).map { match.range(at: $0).location == NSNotFound ? nil : (text as NSString).substring(with: match.range(at: $0)) }
    }

    func replace(_ text: String, _ with: String) -> String { made.stringByReplacingMatches(in: text, range: all(text), withTemplate: with) }

    func split(_ text: String) -> [String] {
        var out: [String] = [], from = 0
        let whole = text as NSString
        for match in made.matches(in: text, range: all(text)) {
            out.append(whole.substring(with: NSRange(location: from, length: match.range.location - from)))
            from = NSMaxRange(match.range)
        }
        return out + [whole.substring(from: from)]
    }
}

extension String {
    var trimmed: String { trimmingCharacters(in: .whitespacesAndNewlines) }
    var trimmedEnd: String { String(reversed().drop { $0.isWhitespace }.reversed()) }
    var trimmedStart: String { String(drop { $0.isWhitespace }) }
}
