import Foundation

/// Captures' own small decisions, free of the screen so they can be checked by themselves.
enum CapturesRules {
    /// "38 min", "42 s", "1 h 12 min".
    static func length(_ seconds: Int?) -> String? {
        guard let seconds, seconds > 0 else { return nil }
        if seconds < 60 { return "\(seconds) s" }
        let minutes = Int((Double(seconds) / 60).rounded())
        if minutes < 60 { return "\(minutes) min" }
        return minutes % 60 == 0 ? "\(minutes / 60) h" : "\(minutes / 60) h \(minutes % 60) min"
    }

    /// "9:20", "1:02:03".
    static func clock(_ seconds: Double) -> String {
        let all = max(Int(seconds), 0)
        let end = String(format: "%02d", all % 60)
        return all < 3600 ? "\(all / 60):\(end)" : "\(all / 3600):\(String(format: "%02d", all / 60 % 60)):\(end)"
    }

    /// The heading a day's captures stand under: Today, Yesterday, Saturday, January 4.
    static func head(_ date: Date, now: Date = .now, calendar: Calendar = .current) -> String {
        let days = calendar.dateComponents([.day], from: calendar.startOfDay(for: date), to: calendar.startOfDay(for: now)).day ?? 0
        switch days {
        case ...0: return "Today"
        case 1: return "Yesterday"
        case 2...6: return date.formatted(.dateTime.weekday(.wide))
        default:
            return calendar.isDate(date, equalTo: now, toGranularity: .year)
                ? date.formatted(.dateTime.month(.wide).day()) : date.formatted(.dateTime.month(.wide).day().year())
        }
    }

    /// "Today", "Sat", "Jan 4".
    static func short(_ date: Date) -> String {
        let days = Calendar.current.dateComponents([.day], from: Calendar.current.startOfDay(for: date), to: Calendar.current.startOfDay(for: .now)).day ?? 0
        return days <= 0 ? "Today" : days < 7 ? date.formatted(.dateTime.weekday(.abbreviated)) : date.formatted(.dateTime.month(.abbreviated).day())
    }

    struct NoteLine: Equatable {
        enum Kind: Equatable { case heading, words, item(String) }
        let kind: Kind
        let text: String
    }

    /// Notes of the kind the phone writes, line by line. Anything richer (tables, code, quotes, ticks) is not for this.
    static func notes(_ markdown: String) -> [NoteLine]? {
        var lines: [NoteLine] = []
        for raw in markdown.components(separatedBy: .newlines) {
            let line = raw.trimmingCharacters(in: .whitespaces)
            if line.isEmpty { continue }
            if raw.hasPrefix("  ") || raw.hasPrefix("\t") || line.hasPrefix("|") || line.hasPrefix(">") || line.hasPrefix("```") || line.hasPrefix("- [") || line.hasPrefix("![") { return nil }
            if let mark = line.prefixMatch(of: /#{1,6} +/) { lines.append(NoteLine(kind: .heading, text: String(line[mark.range.upperBound...]))) }
            else if let mark = line.prefixMatch(of: /[-*+] +/) { lines.append(NoteLine(kind: .item("•"), text: String(line[mark.range.upperBound...]))) }
            else if let mark = line.prefixMatch(of: /(\d+)[.)] +/) { lines.append(NoteLine(kind: .item("\(mark.output.1)."), text: String(line[mark.range.upperBound...]))) }
            else { lines.append(NoteLine(kind: .words, text: line)) }
        }
        return lines
    }

    /// Under a capture's title: when, how long, where.
    static func about(_ date: Date, seconds: Int?, place: String?, now: Date = .now) -> String {
        let over = date.addingTimeInterval(Double(seconds ?? 0))
        // Whole hours without their minutes: "at 7 AM".
        let time = date.formatted(date: .omitted, time: .shortened).replacingOccurrences(of: ":00", with: "")
        let when = seconds != nil && abs(now.timeIntervalSince(over)) < 300 ? "Just now" : "\(head(date, now: now)) at \(time)"
        // A video call's place is its link, which says nothing here.
        let place = place.flatMap { $0.contains("://") || $0.trimmingCharacters(in: .whitespaces).isEmpty ? nil : $0 }
        return [when, length(seconds), place].compactMap { $0 }.joined(separator: ", ")
    }

    /// The first words of a summary, without its headings and marks, for a row.
    static func outcome(_ markdown: String?) -> String? {
        guard let markdown else { return nil }
        for line in markdown.components(separatedBy: .newlines) {
            let text = line.trimmingCharacters(in: .whitespaces)
            guard !text.isEmpty, !text.hasPrefix("#"), !text.hasPrefix("---") else { continue }
            // A bold line alone is a heading too.
            if text.hasPrefix("**"), text.hasSuffix("**") || text.hasSuffix("**:") { continue }
            let clean = text.replacingOccurrences(of: #"^([-*+]|\d+\.)\s+(\[[ xX]\]\s*)?"#, with: "", options: .regularExpression)
                .replacingOccurrences(of: #"\[([^\]]+)\]\([^)]*\)"#, with: "$1", options: .regularExpression)
                .replacingOccurrences(of: #"[*_`]{1,3}"#, with: "", options: .regularExpression)
                .trimmingCharacters(in: .whitespaces)
            if !clean.isEmpty { return clean }
        }
        return nil
    }

    struct Line: Equatable, Identifiable {
        let id: Int
        let who: String?
        var text: String
    }

    /// The saved words: one `[who] text` a line. A line without a name goes on with the one before it.
    static func lines(_ transcript: String?) -> [Line] {
        var found: [Line] = []
        for raw in (transcript ?? "").components(separatedBy: .newlines) {
            let line = raw.trimmingCharacters(in: .whitespaces)
            guard !line.isEmpty else { continue }
            if line.hasPrefix("["), let close = line.firstIndex(of: "]") {
                let who = line[line.index(after: line.startIndex)..<close].trimmingCharacters(in: .whitespaces)
                // The phone's recorder writes a colon after the name, the website's none.
                let text = line[line.index(after: close)...].drop { $0 == ":" || $0 == " " }
                found.append(Line(id: found.count, who: who.isEmpty ? nil : who, text: String(text)))
            } else if found.isEmpty {
                found.append(Line(id: 0, who: nil, text: line))
            } else {
                found[found.count - 1].text += "\n" + line
            }
        }
        return found
    }

    /// The line a quote was taken from.
    static func line(of quote: String?, in lines: [Line]) -> Line? {
        guard let quote else { return nil }
        let wanted = plain(quote)
        guard wanted.count > 3 else { return nil }
        return lines.first { plain($0.text).contains(wanted) } ?? lines.first { let said = plain($0.text); return said.count > 12 && wanted.contains(said) }
    }

    /// "You said this", or who did.
    static func said(by who: String?, person: String) -> String {
        guard let who else { return "Said" }
        let first = person.split(separator: " ").first.map(String.init) ?? person
        if ["you", "me", person.lowercased(), first.lowercased()].contains(who.lowercased()) { return "You said this" }
        // "Speaker 2" names nobody.
        return who.range(of: #"(?i)^(speaker|spk|mic|microphone|system)\b"#, options: .regularExpression) != nil ? "Said" : "\(who) said this"
    }

    /// Whether a capture has the words someone looks for, in its name, its notes or what was said.
    static func matches(_ words: String, in texts: [String?]) -> Bool {
        let wanted = words.lowercased().split(separator: " ").map(String.init)
        guard !wanted.isEmpty else { return true }
        let all = texts.compactMap { $0?.lowercased() }.joined(separator: "\n")
        return wanted.allSatisfy(all.contains)
    }

    /// The one project a recording names. Two or none is no answer.
    static func project(for texts: [String?], among names: [String]) -> String? {
        let all = " " + plain(texts.compactMap { $0 }.joined(separator: " ")) + " "
        let named = Set(names.filter { let name = plain($0); return name.count > 3 && all.contains(" \(name) ") })
        return named.count == 1 ? named.first : nil
    }

    /// The names worth showing: a phone hears a whole room as one voice, and one name on every line says nothing.
    static func namesHelp(_ lines: [Line]) -> Bool { Set(lines.compactMap(\.who)).count > 1 }

    enum Mark { case heading, bold, italic, list, numbers }

    /// A mark put on a note where the person is writing. Gives the note back, and where the writing goes on.
    static func mark(_ mark: Mark, _ text: String, from start: Int, to end: Int) -> (text: String, start: Int, end: Int) {
        var letters = Array(text)
        let start = min(max(start, 0), letters.count), end = min(max(end, start), letters.count)
        if mark == .bold || mark == .italic {
            let sign = Array(mark == .bold ? "**" : "*")
            letters.insert(contentsOf: sign, at: end)
            letters.insert(contentsOf: sign, at: start)
            return (String(letters), start + sign.count, end + sign.count)
        }
        let prefix = Array(mark == .heading ? "### " : mark == .list ? "- " : "1. ")
        let line = (letters[..<start].lastIndex(of: "\n") ?? -1) + 1
        // Pressed again, it comes off.
        if letters[line...].starts(with: prefix) {
            letters.removeSubrange(line..<line + prefix.count)
            return (String(letters), max(line, start - prefix.count), max(line, end - prefix.count))
        }
        letters.insert(contentsOf: prefix, at: line)
        return (String(letters), start + prefix.count, end + prefix.count)
    }

    private static func plain(_ text: String) -> String {
        String(text.lowercased().unicodeScalars.map { CharacterSet.alphanumerics.contains($0) ? Character($0) : " " })
            .split(separator: " ").joined(separator: " ")
    }
}
