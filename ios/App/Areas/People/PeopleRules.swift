import Foundation

enum PeopleWords {
    /// "Alder Hotel" for "The Alder Hotel": what its initials and the ask bar go by.
    static func short(_ company: String) -> String { company.hasPrefix("The ") ? String(company.dropFirst(4)) : company }

    /// Beside a row: "Today", "Yesterday", "Mon", "Dec 28".
    static func day(_ at: Date, now: Date = .now, calendar: Calendar = .current) -> String {
        let days = calendar.dateComponents([.day], from: calendar.startOfDay(for: at), to: calendar.startOfDay(for: now)).day ?? 0
        if days == 0 { return "Today" }
        if days == 1 { return "Yesterday" }
        if (2...6).contains(days) { return at.formatted(.dateTime.weekday(.abbreviated)) }
        return calendar.isDate(at, equalTo: now, toGranularity: .year) ? at.formatted(.dateTime.month(.abbreviated).day()) : at.formatted(.dateTime.month(.abbreviated).day().year())
    }

    /// Spoken to in the last week.
    static func isLately(_ at: Date?, now: Date = .now) -> Bool { at.map { $0 <= now.addingTimeInterval(60) && now.timeIntervalSince($0) < 7 * 86_400 } ?? false }

    /// "38 min", "1 h 5 min".
    static func length(_ start: Date?, _ end: Date?) -> String? {
        guard let start, let end, end > start else { return nil }
        let minutes = max(1, Int((end.timeIntervalSince(start) / 60).rounded()))
        return minutes < 60 ? "\(minutes) min" : minutes % 60 == 0 ? "\(minutes / 60) h" : "\(minutes / 60) h \(minutes % 60) min"
    }

    /// The number as the phone dials it.
    static func dial(_ number: String?) -> String? {
        guard let number else { return nil }
        let digits = number.filter { $0.isNumber || $0 == "+" }
        return digits.filter(\.isNumber).count < 3 ? nil : digits
    }
}
