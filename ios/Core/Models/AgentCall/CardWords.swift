import Foundation

/// The small words of a card.
enum CardWords {
    struct Line: Equatable {
        let text: String
        var isHeading = false
    }

    /// A document's first lines, without the marks it is written with.
    static func opening(_ markdown: String, lines most: Int = 4) -> [Line] {
        var out: [Line] = []
        var inCode = false
        for raw in markdown.components(separatedBy: .newlines) {
            let line = raw.trimmingCharacters(in: .whitespaces)
            if line.hasPrefix("```") { inCode.toggle(); continue }
            guard !inCode, !line.isEmpty, !line.hasPrefix("|"), !line.hasPrefix("<"), !line.hasPrefix("!["), line.contains(where: { $0.isLetter || $0.isNumber }) else { continue }
            let heading = line.range(of: #"^#{1,6}\s+"#, options: .regularExpression) != nil || (line.hasPrefix("**") && (line.hasSuffix("**") || line.hasSuffix("**:")))
            let text = plain(line)
            if !text.isEmpty { out.append(Line(text: text, isHeading: heading)) }
            if out.count == most { break }
        }
        // A heading with nothing under it says little.
        while out.count > 1, out.last?.isHeading == true { out.removeLast() }
        return out
    }

    private static func plain(_ line: String) -> String {
        line.replacingOccurrences(of: #"^(#{1,6}|>|[-*+]|\d+[.)])\s+(\[[ xX]\]\s*)?"#, with: "", options: .regularExpression)
            .replacingOccurrences(of: #"\[([^\]]+)\]\([^)]*\)"#, with: "$1", options: .regularExpression)
            .replacingOccurrences(of: #"[*`]{1,3}"#, with: "", options: .regularExpression)
            .trimmingCharacters(in: .whitespaces)
    }

    /// "4 things, 2 are done".
    static func cameOfIt(_ all: Int, done: Int) -> String? {
        guard all > 0 else { return nil }
        let things = all == 1 ? "1 thing" : "\(all) things"
        if done == 0 { return things }
        if done >= all { return all == 1 ? "1 thing, and it’s done" : "\(things), all done" }
        return "\(things), \(done) \(done == 1 ? "is" : "are") done"
    }

    /// "2 notes and 1 file".
    static func inside(notes: Int, files: Int) -> String? {
        let parts = [notes > 0 ? "\(notes) \(notes == 1 ? "note" : "notes")" : nil, files > 0 ? "\(files) \(files == 1 ? "file" : "files")" : nil].compactMap { $0 }
        return parts.isEmpty ? nil : parts.joined(separator: " and ")
    }

    /// "Amara Reyes", "Amara Reyes and Theo Park", "Amara Reyes, Theo Park and 3 more".
    static func names(_ all: [String]) -> String? {
        switch all.count {
        case 0: nil
        case 1: all[0]
        case 2: "\(all[0]) and \(all[1])"
        default: "\(all[0]), \(all[1]) and \(all.count - 2) more"
        }
    }

    /// How long someone has waited, in whole words: "40 minutes", "12 hours", "3 days".
    static func waited(since: Date?, now: Date = .now) -> String? {
        guard let since else { return nil }
        let minutes = max(0, Int(now.timeIntervalSince(since) / 60))
        func say(_ n: Int, _ one: String) -> String { "\(n) \(one)\(n == 1 ? "" : "s")" }
        if minutes < 1 { return "Just now" }
        if minutes < 60 { return say(minutes, "minute") }
        if minutes < 48 * 60 { return say(minutes / 60, "hour") }
        return say(minutes / (24 * 60), "day")
    }

    /// A start on its tile: "10" over "AM", or "14:30" alone.
    static func tile(_ clock: String) -> (big: String, small: String?) {
        for half in [" AM", " PM"] where clock.hasSuffix(half) { return (String(clock.dropLast(3)), half.trimmingCharacters(in: .whitespaces)) }
        return (clock, nil)
    }

    /// A place in the results on its tile: "27" over "th".
    static func tile(place: String) -> (big: String, small: String?) {
        let number = place.prefix { $0.isNumber }
        return (String(number), place.count > number.count ? String(place.dropFirst(number.count)) : nil)
    }

    struct Step: Equatable { let name: String; let reached: Bool; let now: Bool }

    /// A deal's stages around the one it is on, four at most.
    static func steps(_ names: [String], at now: String, most: Int = 4) -> [Step] {
        guard let index = names.firstIndex(of: now), names.count > 1 else { return [] }
        let first = min(max(0, index - 1), max(0, names.count - most))
        return names.enumerated().dropFirst(first).prefix(most).map { Step(name: $0.element, reached: $0.offset <= index, now: $0.offset == index) }
    }
}
