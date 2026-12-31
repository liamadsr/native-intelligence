import Foundation

/// The mail page's rules that need no screen: which list an email belongs in, how its time reads,
/// when a put-off email comes back, and how a message's text is made safe to send or to show.
enum MailRules {
    enum Segment: Hashable, CaseIterable {
        case needs, customers, team, rest

        var label: String {
            switch self {
            case .needs: "Needs you"
            case .customers: "Customers"
            case .team: "Team"
            case .rest: "The rest"
            }
        }
    }

    /// Whether an email is listed in a segment.
    /// - Parameters:
    ///   - lane: the server's lane: needs, customers, team, other, snoozed, or the id of a lane the person made.
    ///   - home: for an email in Needs you, the lane of who it is with. A customer's email that needs an answer is in both.
    ///   - junk: the mailbox's own spam folder. Never listed.
    static func shows(lane: String, home: String?, tidied: Bool, junk: Bool, in segment: Segment) -> Bool {
        guard !tidied, !junk, lane != "snoozed" else { return false }
        switch segment {
        case .needs: return lane == "needs"
        case .customers: return lane == "customers" || (lane == "needs" && home == "customers")
        case .team: return lane == "team" || (lane == "needs" && home == "team")
        // A lane the person made on the website has no segment here, so its mail is listed with the rest.
        case .rest: return !["needs", "customers", "team"].contains(lane)
        }
    }

    /// "8:02" today, "Mon" within the week, "Dec 3" before that.
    static func time(_ date: Date?, now: Date = Date(), calendar: Calendar = .current, locale: Locale = .current) -> String {
        guard let date else { return "" }
        if calendar.isDate(date, inSameDayAs: now) {
            let full = style(date, .dateTime.hour(.defaultDigits(amPM: .omitted)).minute(), calendar, locale)
            return full.trimmingCharacters(in: .whitespaces)
        }
        let days = calendar.dateComponents([.day], from: calendar.startOfDay(for: date), to: calendar.startOfDay(for: now)).day ?? 0
        if (1...6).contains(days) { return style(date, .dateTime.weekday(.abbreviated), calendar, locale) }
        if calendar.component(.year, from: date) == calendar.component(.year, from: now) { return style(date, .dateTime.month(.abbreviated).day(), calendar, locale) }
        return style(date, .dateTime.year().month(.abbreviated).day(), calendar, locale)
    }

    /// Over an open email: "8:02 AM", "Monday, 8:02 AM", "December 3".
    static func longTime(_ date: Date?, now: Date = Date(), calendar: Calendar = .current, locale: Locale = .current) -> String {
        guard let date else { return "" }
        let clock = style(date, .dateTime.hour().minute(), calendar, locale)
        let days = calendar.dateComponents([.day], from: calendar.startOfDay(for: date), to: calendar.startOfDay(for: now)).day ?? 0
        if days == 0 { return clock }
        if days == 1 { return "Yesterday, \(clock)" }
        if (2...6).contains(days) { return "\(style(date, .dateTime.weekday(.wide), calendar, locale)), \(clock)" }
        return style(date, .dateTime.month(.wide).day(), calendar, locale)
    }

    private static func style(_ date: Date, _ style: Date.FormatStyle, _ calendar: Calendar, _ locale: Locale) -> String {
        var style = style.locale(locale)
        style.timeZone = calendar.timeZone
        return date.formatted(style)
    }

    // MARK: - Later

    struct Later: Equatable, Identifiable {
        let id: String
        let icon: String
        let title: String
        let detail: String
        let at: Date
        /// The end of "It comes back …".
        let back: String
    }

    /// When an email can come back, as the website offers it: later today while there is a later today, tomorrow, next Monday.
    static func laterChoices(now: Date = Date(), calendar: Calendar = .current) -> [Later] {
        let today = calendar.startOfDay(for: now)
        func at(_ day: Int, _ hour: Int) -> Date {
            let date = calendar.date(byAdding: .day, value: day, to: today) ?? today
            return calendar.date(bySettingHour: hour, minute: 0, second: 0, of: date) ?? date
        }
        let hour = calendar.component(.hour, from: now)
        var choices: [Later] = []
        if hour < 13 { choices.append(Later(id: "afternoon", icon: "sun", title: "This afternoon", detail: "2 PM", at: at(0, 14), back: "this afternoon")) }
        else if hour < 17 { choices.append(Later(id: "evening", icon: "moon", title: "This evening", detail: "6 PM", at: at(0, 18), back: "this evening")) }
        choices.append(Later(id: "tomorrow", icon: "sunrise", title: "Tomorrow morning", detail: "8 AM", at: at(1, 8), back: "tomorrow morning"))
        // Sunday is 1. On a Sunday, tomorrow is that Monday, so next week is the one after.
        let toMonday = (9 - calendar.component(.weekday, from: now)) % 7
        let days = toMonday == 0 ? 7 : toMonday == 1 ? 8 : toMonday
        choices.append(Later(id: "week", icon: "calendar-days", title: "Next week", detail: "Monday, 8 AM", at: at(days, 8), back: "next week"))
        return choices
    }

    // MARK: - Writing

    /// Typed text as the HTML of an email: every character stays a character, blank lines part paragraphs.
    static func html(_ text: String) -> String {
        text.replacingOccurrences(of: "\r\n", with: "\n")
            .replacingOccurrences(of: "&", with: "&amp;")
            .replacingOccurrences(of: "<", with: "&lt;")
            .replacingOccurrences(of: ">", with: "&gt;")
            .replacingOccurrences(of: "\"", with: "&quot;")
            .components(separatedBy: "\n\n")
            .map { $0.trimmingCharacters(in: .newlines) }
            .filter { !$0.isEmpty }
            .map { "<p>" + $0.replacingOccurrences(of: "\n", with: "<br>") + "</p>" }
            .joined()
    }

    /// The addresses in a typed line, parted by commas, semicolons or spaces; nil when one of them isn't an address.
    static func addresses(_ line: String) -> [String]? {
        let parts = line.split(whereSeparator: { ",; \n\t".contains($0) }).map(String.init)
        guard !parts.isEmpty, parts.allSatisfy({ $0.range(of: #"^[^@\s<>"]+@[^@\s<>"]+\.[^@\s<>".]+$"#, options: .regularExpression) != nil }) else { return nil }
        var seen: Set<String> = []
        return parts.filter { seen.insert($0.lowercased()).inserted }
    }

    // MARK: - Reading

    /// A message's own words, and the older ones quoted under them.
    static func parted(_ text: String) -> (words: String, quoted: String?) {
        let lines = text.replacingOccurrences(of: "\r\n", with: "\n").components(separatedBy: "\n")
        let start = lines.indices.first { index in
            let line = lines[index].trimmingCharacters(in: .whitespaces)
            if line.hasPrefix("-----Original Message") { return true }
            // "On Monday, … wrote:", which may break over two lines, with the quote right under it.
            if line.hasPrefix("On "), let end = [index, index + 1].first(where: { lines.indices.contains($0) && lines[$0].trimmingCharacters(in: .whitespaces).hasSuffix("wrote:") }) {
                return lines[(end + 1)...].first { !$0.trimmingCharacters(in: .whitespaces).isEmpty }?.hasPrefix(">") == true
            }
            // A quote that runs to the end. One in the middle is part of an answer written between the lines.
            return line.hasPrefix(">") && lines[index...].allSatisfy { $0.hasPrefix(">") || $0.trimmingCharacters(in: .whitespaces).isEmpty }
        }
        guard let start else { return (tidy(text), nil) }
        let words = tidy(lines[..<start].joined(separator: "\n"))
        // Nothing but a quote (a forward): show it all.
        guard !words.isEmpty else { return (tidy(text), nil) }
        return (words, tidy(lines[start...].joined(separator: "\n")))
    }

    private static func tidy(_ text: String) -> String {
        text.replacingOccurrences(of: "\r\n", with: "\n")
            .replacingOccurrences(of: #"\n[ \t]*\n([ \t]*\n)+"#, with: "\n\n", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// The words of an HTML message, for a draft that has no plain text of its own.
    static func plain(_ html: String) -> String {
        var text = html
        for (pattern, with) in [
            (#"(?is)<(style|script|head|title)\b.*?</\1\s*>"#, ""), (#"(?s)<!--.*?-->"#, ""), (#"\s+"#, " "),
            (#"(?i)<br\s*/?>"#, "\n"), (#"(?i)</(p|h[1-6]|blockquote)\s*>"#, "\n\n"), (#"(?i)</(div|li|tr)\s*>"#, "\n"), (#"(?s)<[^>]*>"#, ""),
        ] { text = text.replacingOccurrences(of: pattern, with: with, options: .regularExpression) }
        for (entity, character) in [("&nbsp;", " "), ("&lt;", "<"), ("&gt;", ">"), ("&quot;", "\""), ("&#39;", "'"), ("&apos;", "'"), ("&rsquo;", "’"), ("&amp;", "&")] {
            text = text.replacingOccurrences(of: entity, with: character)
        }
        return tidy(text.components(separatedBy: "\n").map { $0.trimmingCharacters(in: .whitespaces) }.joined(separator: "\n"))
    }

    /// Whether plain text would lose something the sender's own layout has: pictures, tables, links with other words on them.
    static func needsLayout(_ html: String) -> Bool {
        html.range(of: #"(?i)<(img|table|video|svg)\b|<a\b[^>]*href\s*=\s*["']?https?:"#, options: .regularExpression) != nil
    }

    /// Whether it has its own page design, to be shown on white paper as its sender made it.
    static func isDesigned(_ html: String) -> Bool {
        html.range(of: #"(?i)<table\b|<style\b|background(-color)?\s*:|bgcolor\s*="#, options: .regularExpression) != nil
    }

    static func hasRemotePictures(_ html: String) -> Bool {
        html.range(of: #"(?i)<img\b[^>]*src\s*=\s*["']?\s*(https?:)?//|url\(\s*["']?\s*(https?:)?//"#, options: .regularExpression) != nil
    }

    /// The page a message is shown in. Its policy lets nothing be fetched and nothing run; pictures come from
    /// the web only once asked for, since fetching one tells the sender it was opened.
    static func page(_ html: String, pictures: Bool, paper: Bool) -> String {
        // The policy doesn't cover the hints a browser follows early, and a base would change where links go.
        // Again until none is left: taking one out can put another together.
        var body = html
        while true {
            let less = body.replacingOccurrences(of: #"(?i)<(link|base|meta)\b[^>]*>"#, with: "", options: .regularExpression)
            if less == body { break }
            body = less
        }
        let policy = "default-src 'none'; style-src 'unsafe-inline'; img-src data:\(pictures ? " https: http:" : ""); form-action 'none'; frame-src 'none'"
        let ink = paper ? "color:#0d0d0d;background:#fff" : "color:#0d0d0d"
        let dark = paper ? "" : "@media(prefers-color-scheme:dark){html,body{color:#ededed}#ni *{color:inherit!important}#ni a{color:#a9c6ff!important}}"
        let hidden = pictures ? "img[src^=\"cid:\"]{display:none}" : "img:not([src^=\"data:\"]){display:none!important}"
        return """
        <!DOCTYPE html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="\(policy)">
        <meta http-equiv="x-dns-prefetch-control" content="off"><meta name="viewport" content="width=device-width,initial-scale=1">
        <style>:root{color-scheme:\(paper ? "light" : "light dark")}html,body{margin:0;padding:0;\(ink);font:17px/25px -apple-system,sans-serif;-webkit-text-size-adjust:100%;overflow-wrap:anywhere}
        #ni{display:flow-root}#ni img{max-width:100%;height:auto}#ni p:first-child{margin-top:0}a{color:#1a4fc4}blockquote{margin:12px 0;padding-left:12px;border-left:2px solid #8a8a8a}\(hidden)\(dark)</style>
        </head><body><div id="ni">\(body)</div></body></html>
        """
    }

    static func size(_ bytes: Int?) -> String? {
        guard let bytes, bytes > 0 else { return nil }
        return Int64(bytes).formatted(.byteCount(style: .file))
    }

    /// A file's name, safe as one on this phone.
    static func fileName(_ name: String) -> String {
        let clean = name.components(separatedBy: CharacterSet(charactersIn: "/\\:\0").union(.newlines)).joined(separator: "-").trimmingCharacters(in: CharacterSet(charactersIn: ". "))
        return clean.isEmpty ? "Attachment" : String(clean.suffix(120))
    }

    /// "19 emails", "19 newsletters", "19 newsletters and updates": what the morning tidy put away.
    static func tidied(_ groups: [String?]) -> String {
        let kinds = Set(groups.map { $0 ?? "mail" })
        let one = groups.count == 1
        let what: String = switch kinds {
        case ["newsletters"]: one ? "newsletter" : "newsletters"
        case ["updates"]: one ? "update" : "updates"
        case ["newsletters", "updates"]: "newsletters and updates"
        default: one ? "email" : "emails"
        }
        return "Archived \(groups.count) \(what)"
    }

    /// "Joseph filed 26 emails this morning."
    static func filed(_ count: Int, by name: String, at: Date?, now: Date = Date(), calendar: Calendar = .current) -> String {
        var when = ""
        if let at {
            if !calendar.isDate(at, inSameDayAs: now) { when = " since yesterday" }
            else { when = calendar.component(.hour, from: at) < 12 ? " this morning" : " today" }
            if at < now.addingTimeInterval(-2 * 86_400) { when = "" }
        }
        return "\(name) filed \(count) \(count == 1 ? "email" : "emails")\(when)."
    }
}
