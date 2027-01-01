import Foundation

/// The calendar's rules that need no screen: which days a week and a month hold, how a time reads,
/// where events lie beside each other, and which other times are free.
enum CalendarRules {
    struct Span: Equatable {
        let start: Date
        let end: Date
        func overlaps(_ other: Span) -> Bool { start < other.end && other.start < end }
    }

    /// The week a day is in, Monday first, as drawn.
    static func week(of date: Date, calendar: Calendar = .current) -> [Date] {
        let day = calendar.startOfDay(for: date)
        let back = (calendar.component(.weekday, from: day) + 5) % 7
        return (0..<7).compactMap { calendar.date(byAdding: .day, value: $0 - back, to: day) }
    }

    /// A month's days, with the empty places before the first one.
    static func month(of date: Date, calendar: Calendar = .current) -> [Date?] {
        guard let whole = calendar.dateInterval(of: .month, for: date), let count = calendar.range(of: .day, in: .month, for: date)?.count else { return [] }
        let empty = (calendar.component(.weekday, from: whole.start) + 5) % 7
        return Array(repeating: nil, count: empty) + (0..<count).map { calendar.date(byAdding: .day, value: $0, to: whole.start) }
    }

    /// A moment, or for "2027-01-05" the start of that day here, whatever the clocks do in between.
    static func date(_ text: String?, calendar: Calendar = .current) -> Date? {
        guard let text, !text.isEmpty else { return nil }
        if text.count == 10 {
            let parts = text.split(separator: "-").compactMap { Int($0) }
            guard parts.count == 3 else { return nil }
            return calendar.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2]))
        }
        if let date = try? Date(text, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true)) { return date }
        return try? Date(text, strategy: .iso8601)
    }

    // MARK: - Words

    /// "10 AM", "1:30 PM", or "13:30" where clocks run to 24.
    static func clock(_ date: Date, calendar: Calendar = .current, locale: Locale = .current) -> String {
        var style = Date.FormatStyle.dateTime.hour()
        if calendar.component(.minute, from: date) != 0 || uses24(locale) { style = style.minute() }
        style.timeZone = calendar.timeZone
        // The space before AM is a narrow one in newer systems.
        return date.formatted(style.locale(locale)).replacingOccurrences(of: "\u{202F}", with: " ")
    }

    static func uses24(_ locale: Locale) -> Bool { [.zeroToTwentyThree, .oneToTwentyFour].contains(locale.hourCycle) }

    /// "10 to 11 AM", "11 AM to 1 PM", "1 to 2:30 PM".
    static func range(_ span: Span, calendar: Calendar = .current, locale: Locale = .current) -> String {
        let start = clock(span.start, calendar: calendar, locale: locale), end = clock(span.end, calendar: calendar, locale: locale)
        guard span.end > span.start else { return start }
        for half in [" AM", " PM"] where start.hasSuffix(half) && end.hasSuffix(half) && calendar.isDate(span.start, inSameDayAs: span.end) { return "\(start.dropLast(3)) to \(end)" }
        return "\(start) to \(end)"
    }

    /// "Today", "Tomorrow", "Monday, January 11".
    static func day(_ date: Date, now: Date = Date(), calendar: Calendar = .current, locale: Locale = .current) -> String {
        let days = calendar.dateComponents([.day], from: calendar.startOfDay(for: now), to: calendar.startOfDay(for: date)).day ?? 0
        if days == 0 { return "Today" }
        if days == 1 { return "Tomorrow" }
        if days == -1 { return "Yesterday" }
        var style = Date.FormatStyle.dateTime.weekday(.wide).month(.wide).day()
        if calendar.component(.year, from: date) != calendar.component(.year, from: now) { style = style.year() }
        style.timeZone = calendar.timeZone
        return date.formatted(style.locale(locale))
    }

    // MARK: - The day's timeline

    /// Side by side where they are at the same time: each event's column, and how many columns its group has.
    static func columns(_ spans: [Span]) -> [(column: Int, of: Int)] {
        let order = spans.indices.sorted { (spans[$0].start, spans[$1].end) < (spans[$1].start, spans[$0].end) }
        var out = Array(repeating: (column: 0, of: 1), count: spans.count)
        var group: [Int] = [], ends: [Date] = [], last = Date.distantPast
        func close() {
            for index in group { out[index].of = max(ends.count, 1) }
            group = []
            ends = []
        }
        for index in order {
            let span = spans[index]
            if span.start >= last { close(); last = .distantPast }
            let column = ends.firstIndex { $0 <= span.start } ?? ends.count
            if column == ends.count { ends.append(span.end) } else { ends[column] = span.end }
            out[index].column = column
            group.append(index)
            last = max(last, span.end)
        }
        close()
        return out
    }

    /// The hours a day shows: seven to four as drawn, more where something is earlier or later, or it is later now.
    static func hours(_ spans: [Span], day: Date, now: Date = Date(), calendar: Calendar = .current) -> ClosedRange<Int> {
        var first = 7, last = 17
        guard let next = calendar.date(byAdding: .day, value: 1, to: calendar.startOfDay(for: day)) else { return first...last }
        for span in spans {
            first = min(first, span.start < calendar.startOfDay(for: day) ? 0 : calendar.component(.hour, from: span.start))
            last = max(last, span.end >= next ? 24 : calendar.component(.hour, from: span.end) + 1)
        }
        if calendar.isDate(now, inSameDayAs: day) {
            first = min(first, calendar.component(.hour, from: now))
            last = max(last, calendar.component(.hour, from: now) + 1)
        }
        return first...min(last, 24)
    }

    // MARK: - Another time

    struct Slot: Equatable, Identifiable {
        let span: Span
        let detail: String
        var id: Date { span.start }
    }

    /// Up to three other times for an event, free on the person's own calendar, in working hours: the next one after it,
    /// a later one that day, and the same time on a coming weekday.
    static func otherTimes(for event: Span, busy: [Span], now: Date = Date(), calendar: Calendar = .current) -> [Slot] {
        let length = event.end.timeIntervalSince(event.start)
        guard length > 0, length <= 9 * 3600 else { return [] }
        func free(_ start: Date) -> Span? {
            let span = Span(start: start, end: start.addingTimeInterval(length))
            let day = calendar.startOfDay(for: start)
            guard start > now, span.start != event.start,
                  let open = calendar.date(bySettingHour: 8, minute: 0, second: 0, of: day), let close = calendar.date(bySettingHour: 18, minute: 0, second: 0, of: day),
                  start >= open, span.end <= close, !busy.contains(where: { $0.overlaps(span) }) else { return nil }
            return span
        }
        func weekend(_ day: Date) -> Bool { [1, 7].contains(calendar.component(.weekday, from: day)) }
        var slots: [Slot] = []
        let own = max(calendar.startOfDay(for: event.start), calendar.startOfDay(for: now))
        if let right = free(event.end) { slots.append(Slot(span: right, detail: "Free, right after")) }
        // On the hour, that day: one that isn't touching the first.
        let sameDay = (8..<18).compactMap { calendar.date(bySettingHour: $0, minute: 0, second: 0, of: own) }.compactMap(free)
        let later = sameDay.first { slot in slot.start > event.end && !slots.contains { $0.span.overlaps(slot) || $0.span.end == slot.start } } ?? sameDay.first { slot in !slots.contains { $0.span == slot } }
        if let later { slots.append(Slot(span: later, detail: "You’re free")) }
        // Then the same time of day on the next weekdays.
        let time = calendar.dateComponents([.hour, .minute], from: event.start)
        for ahead in 1...14 where slots.count < 3 {
            guard let day = calendar.date(byAdding: .day, value: ahead, to: own), !weekend(day) || weekend(event.start),
                  let start = calendar.date(bySettingHour: time.hour ?? 9, minute: time.minute ?? 0, second: 0, of: day), let span = free(start) else { continue }
            slots.append(Slot(span: span, detail: "Same time, and you’re free"))
        }
        return slots
    }
}
