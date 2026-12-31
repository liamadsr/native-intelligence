import Foundation

/// The words around a lead: how they got in touch, how long they have waited, when to follow up.
enum LeadWords {
    static func source(_ source: String?) -> String {
        switch source {
        case "phone": "Phone call"
        case "email": "Email"
        case "form": "Website form"
        case "booking": "Booking"
        case "text": "Text"
        case "manual": "Added by hand"
        default: "Got in touch"
        }
    }

    /// "Called yesterday at 7:40 PM."
    static func lastInTouch(_ source: String?, _ at: Date?, now: Date = .now, calendar: Calendar = .current) -> String {
        let did = switch source {
        case "phone": "Called"
        case "email": "Emailed"
        case "form": "Filled in your form"
        case "booking": "Booked"
        case "text": "Texted"
        case "manual": "Added"
        default: "Got in touch"
        }
        guard let at else { return did + "." }
        return "\(did) \(day(at, now: now, calendar: calendar)) at \(at.formatted(date: .omitted, time: .shortened))."
    }

    /// "yesterday", "on Monday", "on Dec 28".
    static func day(_ at: Date, now: Date = .now, calendar: Calendar = .current) -> String {
        let days = daysBetween(at, now, calendar)
        if days == 0 { return "today" }
        if days == 1 { return "yesterday" }
        if (2...6).contains(days) { return "on " + at.formatted(.dateTime.weekday(.wide)) }
        return "on " + at.formatted(.dateTime.month(.abbreviated).day())
    }

    /// Beside a row: "40 min", "12 h", "3 days".
    static func waited(since: Date?, now: Date = .now) -> String? {
        guard let since else { return nil }
        let minutes = max(0, Int(now.timeIntervalSince(since) / 60))
        if minutes < 1 { return "Now" }
        if minutes < 60 { return "\(minutes) min" }
        if minutes < 48 * 60 { return "\(minutes / 60) h" }
        return "\(minutes / (24 * 60)) days"
    }

    static func followUp(_ at: Date?, now: Date = .now, calendar: Calendar = .current) -> String? {
        guard let at else { return nil }
        let days = daysBetween(now, at, calendar)
        if days <= 0 { return "Follow up today" }
        if days == 1 { return "Follow up tomorrow" }
        return "Follow up " + at.formatted(.dateTime.month(.abbreviated).day())
    }

    /// Why a reply didn't reach them, in the website's words.
    static func failure(_ kind: String, to: String?) -> String {
        let saved = "Your words are saved, and it’s still your turn."
        let number = to ?? "That number"
        return switch kind {
        case "landline": "\(number) is a landline, so it can’t get texts. \(saved)"
        case "unreachable": "\(number) can’t be reached by text right now. \(saved)"
        case "opted_out": "They asked not to get texts. \(saved)"
        case "no_number": "Your business number can’t text \(to ?? "them") yet. \(saved)"
        case "daily_cap": "They have had the most texts one person gets in a day. \(saved)"
        default: "It was refused on the way\(to.map { " to " + $0 } ?? ""). \(saved)"
        }
    }

    /// A part of the reply only the person can fill in is still open.
    static func needsInput(_ text: String) -> Bool { text.range(of: #"\[NEEDS INPUT\b"#, options: [.regularExpression, .caseInsensitive]) != nil }

    static func first(_ name: String) -> String { name.split(separator: " ").first.map(String.init) ?? name }
    /// A caller nobody named goes by their number.
    static func isNamed(_ name: String) -> Bool { name.contains(where: \.isLetter) }

    static func daysBetween(_ a: Date, _ b: Date, _ calendar: Calendar) -> Int {
        calendar.dateComponents([.day], from: calendar.startOfDay(for: a), to: calendar.startOfDay(for: b)).day ?? 0
    }
}

/// One line about someone new, taken apart: "Bea at the bookstore, flowers for a reading, 845 555 0123".
struct SpokenLead: Equatable {
    var name = ""
    var request: String?
    var email: String?
    var phone: String?

    init(_ line: String) {
        var rest = line
        if let at = rest.range(of: #"[^\s,;<>()]+@[^\s,;<>()]+\.[A-Za-z]{2,}"#, options: .regularExpression) {
            email = String(rest[at])
            rest.removeSubrange(at)
        }
        if let at = rest.range(of: #"\+?\(?\d[\d\s().-]{7,}\d"#, options: .regularExpression), (9...15).contains(rest[at].filter(\.isNumber).count) {
            phone = String(rest[at])
            rest.removeSubrange(at)
        }
        var parts = rest.split(whereSeparator: { ",;\n".contains($0) }).map { $0.trimmingCharacters(in: CharacterSet(charactersIn: " .:-")) }.filter { !$0.isEmpty }
        guard !parts.isEmpty else { return }
        var who = parts.removeFirst()
        // "Bea at the bookstore": the name is Bea, the rest is about them.
        if let turn = who.range(of: #"\s(at|from|with|wants|needs|about|for)\s"#, options: [.regularExpression, .caseInsensitive]) {
            let about = String(who[turn.lowerBound...]).trimmingCharacters(in: .whitespaces)
            who = String(who[..<turn.lowerBound])
            parts.append(about)
        }
        name = String(who.prefix(120))
        guard !parts.isEmpty else { return }
        let words = parts.joined(separator: ", ")
        request = String((words.prefix(1).uppercased() + words.dropFirst()).prefix(200))
    }
}
