import Foundation

/// To do's own small decisions, free of the screen so they can be checked by themselves.
enum TodoRules {
    // MARK: - Days

    /// A due day the way a person says it: Today, Thursday, Next week, Jan 20. With its hour where it has one.
    static func day(_ date: Date, allDay: Bool = true, now: Date = .now, calendar: Calendar = .current) -> String {
        let days = calendar.dateComponents([.day], from: calendar.startOfDay(for: now), to: calendar.startOfDay(for: date)).day ?? 0
        let midnight = calendar.startOfDay(for: date) == date
        let hour = allDay || midnight ? "" : " at \(clock(date, calendar: calendar))"
        switch days {
        case -1: return "Yesterday"
        case 0: return "Today" + hour
        case 1: return "Tomorrow" + hour
        case 2...13:
            var weeks = calendar
            weeks.firstWeekday = 2
            let sameWeek = weeks.isDate(date, equalTo: now, toGranularity: .weekOfYear)
            // Monday, said on a Friday, is Monday; said on a Tuesday it is next week.
            if sameWeek || days <= 4 { return weekday(date, calendar: calendar) + hour }
            let next = weeks.date(byAdding: .weekOfYear, value: 1, to: now).map { weeks.isDate(date, equalTo: $0, toGranularity: .weekOfYear) } ?? false
            return next ? "Next week" : short(date, now: now, calendar: calendar)
        default: return short(date, now: now, calendar: calendar)
        }
    }

    /// The Monday after this week.
    static func nextWeek(from now: Date, calendar: Calendar = .current) -> Date {
        calendar.nextDate(after: calendar.startOfDay(for: now), matching: DateComponents(hour: 0, weekday: 2), matchingPolicy: .nextTime) ?? now
    }

    /// When something happened, inside a sentence: "today", "yesterday", "on Saturday", "on Jan 4".
    static func when(_ date: Date, now: Date = .now, calendar: Calendar = .current) -> String {
        let days = calendar.dateComponents([.day], from: calendar.startOfDay(for: date), to: calendar.startOfDay(for: now)).day ?? 0
        switch days {
        case ...0: return "today"
        case 1: return "yesterday"
        case 2...6: return "on " + weekday(date, calendar: calendar)
        default: return "on " + short(date, now: now, calendar: calendar)
        }
    }

    /// Beside a row: "Today", "Yesterday", "Sunday", "Dec 29".
    static func past(_ date: Date, now: Date = .now, calendar: Calendar = .current) -> String {
        let days = calendar.dateComponents([.day], from: calendar.startOfDay(for: date), to: calendar.startOfDay(for: now)).day ?? 0
        switch days {
        case ...0: return "Today"
        case 1: return "Yesterday"
        case 2...6: return weekday(date, calendar: calendar)
        default: return short(date, now: now, calendar: calendar)
        }
    }

    static func weekday(_ date: Date, calendar: Calendar = .current) -> String {
        var style = Date.FormatStyle.dateTime.weekday(.wide)
        style.timeZone = calendar.timeZone
        return date.formatted(style)
    }

    private static func short(_ date: Date, now: Date, calendar: Calendar) -> String {
        var style = Date.FormatStyle.dateTime.month(.abbreviated).day()
        if !calendar.isDate(date, equalTo: now, toGranularity: .year) { style = style.year() }
        style.timeZone = calendar.timeZone
        return date.formatted(style)
    }

    private static func clock(_ date: Date, calendar: Calendar) -> String {
        var style = calendar.component(.minute, from: date) == 0 ? Date.FormatStyle.dateTime.hour() : Date.FormatStyle.dateTime.hour().minute()
        style.timeZone = calendar.timeZone
        return date.formatted(style)
    }

    // MARK: - Adding

    /// What was typed into "Add something to do": the words, and the day when they end with one.
    static func typed(_ words: String, now: Date = .now, calendar: Calendar = .current) -> (title: String, due: Date?) {
        let text = words.trimmingCharacters(in: .whitespacesAndNewlines)
        let today = calendar.startOfDay(for: now)
        let names = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"]
        guard let match = text.range(of: #"(,|\s)+(on |by )?(today|tomorrow|next week|sunday|monday|tuesday|wednesday|thursday|friday|saturday)[.!]?$"#,
                                     options: [.regularExpression, .caseInsensitive]) else { return (text, nil) }
        let title = String(text[..<match.lowerBound])
        guard !title.isEmpty else { return (text, nil) }
        let said = text[match].lowercased()
        let due: Date?
        if said.contains("today") { due = today }
        else if said.contains("tomorrow") { due = calendar.date(byAdding: .day, value: 1, to: today) }
        else if said.contains("next week") { due = nextWeek(from: now, calendar: calendar) }
        else if let name = names.firstIndex(where: said.contains) {
            due = calendar.nextDate(after: today, matching: DateComponents(hour: 0, weekday: name + 1), matchingPolicy: .nextTime)
        } else { due = nil }
        return (title, due)
    }

    // MARK: - Going through them

    /// A minute and a bit for each.
    static func together(_ count: Int) -> String {
        let minutes = Int((Double(count) * 4 / 3).rounded(.up))
        return "\(count == 1 ? "1 thing" : "\(count) things"), about \(minutes) minutes"
    }

    /// Under "That's everything".
    static func stillOn(_ count: Int, agent: String) -> String {
        guard count > 0 else { return "Nothing waits for you." }
        let words = ["one thing", "two things", "three things", "four things", "five things", "six things", "seven things", "eight things", "nine things"]
        let much = count <= 9 ? words[count - 1] : "\(count) things"
        return "\(agent) is still on \(much) and will tell you when \(count == 1 ? "it’s" : "they’re") done."
    }

    // MARK: - Money

    /// The first amount of money in some words, as it is written there.
    static func amount(in text: String) -> String? {
        text.range(of: #"[$€£]\s?\d[\d,]*(\.\d{1,2})?"#, options: .regularExpression).map { String(text[$0]) }
    }

    /// Whether a yes spends money: it names an amount or a price and says it buys, pays or gives back.
    /// Asking for a face once too often is fine; once too seldom isn't.
    static func costsMoney(kind: String, texts: [String], tool: String?, fields: [String]) -> Bool {
        guard kind == "approval" else { return false }
        let deed = #"(?i)\b(buy|buys|buying|purchase|purchases|order|orders|pay|pays|payment|charge|charges|refund|refunds|transfer|subscribe|top.?up|checkout|donate|tip)\b"#
        let name = (tool ?? "").replacingOccurrences(of: "[_.-]", with: " ", options: .regularExpression)
        // Asking a customer for money is not spending it.
        if name.range(of: #"(?i)payment link|invoice|quote"#, options: .regularExpression) != nil { return false }
        if name.range(of: deed, options: .regularExpression) != nil { return true }
        let priced = texts.contains { amount(in: $0) != nil }
            || fields.contains { $0.range(of: #"(?i)^(amount|price|total|cost|max_?price|budget)(_|$)"#, options: .regularExpression) != nil }
        return priced && texts.contains { $0.range(of: deed, options: .regularExpression) != nil }
    }

    /// What the yes is called, when it spends: "Buy it" or "Pay it".
    static func spendingVerb(_ texts: [String], tool: String?) -> String {
        let all = (texts + [tool ?? ""]).joined(separator: " ").replacingOccurrences(of: "_", with: " ")
        if all.range(of: #"(?i)\b(buy|buys|buying|purchase|purchases|order|orders|checkout)\b"#, options: .regularExpression) != nil { return "Buy it" }
        if all.range(of: #"(?i)\brefunds?\b"#, options: .regularExpression) != nil { return "Refund it" }
        return "Pay it"
    }

    /// `delivery_date` as "Delivery date", for a held call's own fields.
    static func label(_ key: String) -> String {
        let spaced = key.replacingOccurrences(of: "([a-z])([A-Z])", with: "$1 $2", options: .regularExpression)
            .replacingOccurrences(of: "_", with: " ").lowercased()
        return spaced.prefix(1).uppercased() + spaced.dropFirst()
    }

    /// Which of them To do shows.
    enum Show: String, CaseIterable {
        case everything, mine, today, important

        var title: String {
            switch self {
            case .everything: "Everything"
            case .mine: "Only mine"
            case .today: "Today"
            case .important: "Important first"
            }
        }
    }

    /// "Three things need you".
    static func waiting(_ count: Int) -> String {
        let words = ["Nothing needs you", "One thing needs you", "Two things need you", "Three things need you", "Four things need you", "Five things need you",
                     "Six things need you", "Seven things need you", "Eight things need you", "Nine things need you"]
        return words.indices.contains(count) ? words[count] : "\(count) things need you"
    }

    /// Due by the end of today.
    static func isDue(_ date: Date?, now: Date = .now) -> Bool {
        guard let date, let tomorrow = Calendar.current.date(byAdding: .day, value: 1, to: Calendar.current.startOfDay(for: now)) else { return false }
        return date < tomorrow
    }

    /// What costs money, then what goes to a customer, then the rest.
    static func weight(kind: String, title: String, detail: String?) -> Int {
        let words = title + " " + (detail ?? "")
        if words.range(of: #"[$€£]\s?\d"#, options: .regularExpression) != nil { return 0 }
        return kind == "approval" ? 1 : kind == "draft_email" ? 2 : 3
    }
}
