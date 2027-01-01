import Foundation

/// What the widget shows, as it was last read: by the app while it is open, by the widget itself after that.
/// Foundation only: `Scripts/test-widget.sh` runs these rules on the Mac.
struct WidgetDay: Codable, Equatable, Sendable {
    struct Need: Codable, Equatable, Sendable {
        let id: String
        let kind: String
        let title: String
        var hasDraft = true
        var signsIn = false
    }

    struct Event: Codable, Equatable, Sendable {
        let id: String
        let title: String?
        let start: Date
        let end: Date
        let allDay: Bool
        /// As its calendar has it: "#2c8a45".
        let color: String?
    }

    struct Todo: Codable, Equatable, Sendable {
        let id: String
        let title: String
        let due: Date?
    }

    var workspace: String
    var agentName: String?
    var readAt: Date
    /// Everything that needs the person; `needs` may hold only the newest of it.
    var count: Int
    var needs: [Need]
    /// Nil where no calendar could be read.
    var events: [Event]?
    var todos: [Todo]
    var todoCount: Int
    /// When these two came, where they were kept from an earlier read.
    var eventsAt: Date?
    var todosAt: Date?

    /// An earlier read's events, if that was today: another day's would say that today is empty.
    func eventsKept(at now: Date, calendar: Calendar = .current) -> (events: [Event], at: Date)? {
        let at = eventsAt ?? readAt
        return calendar.isDate(at, inSameDayAs: now) ? events.map { ($0, at) } : nil
    }

    /// Whether the widget would look the same.
    func shows(sameAs other: WidgetDay?) -> Bool {
        guard var other else { return false }
        other.readAt = readAt
        other.eventsAt = eventsAt
        other.todosAt = todosAt
        return other == self
    }
}

// MARK: - What the server answers

extension WidgetDay {
    /// The server's words (`GET /api/widget`). Nil when they can't be read.
    /// - Parameter kept: what was known: a calendar that couldn't be read stays as it was.
    init?(answer data: Data, kept: WidgetDay?) {
        struct Answer: Decodable {
            struct Need: Decodable { let id: String; let kind: String; let title: String; let has_draft: Bool?; let signs_in: Bool? }
            struct Event: Decodable { let id: String; let title: String?; let start: String; let end: String?; let all_day: Bool?; let color: String? }
            struct Todo: Decodable { let id: String; let title: String; let due_at: String? }
            let workspace_id: String
            let agent_name: String?
            let read_at: String
            let count: Int
            let needs: [Need]
            let events: [Event]?
            let todos: [Todo]
            let todo_count: Int
        }
        guard let answer = try? JSONDecoder().decode(Answer.self, from: data), let readAt = WidgetWords.date(answer.read_at) else { return nil }
        let workspace = answer.workspace_id.lowercased()
        let old = answer.events == nil && kept?.workspace == workspace ? kept?.eventsKept(at: readAt) : nil
        self.init(
            workspace: workspace, agentName: answer.agent_name, readAt: readAt, count: answer.count,
            needs: answer.needs.map { Need(id: $0.id, kind: $0.kind, title: $0.title, hasDraft: $0.has_draft ?? true, signsIn: $0.signs_in ?? false) },
            events: answer.events.map { $0.compactMap { event in
                guard let start = WidgetWords.date(event.start) else { return nil }
                return Event(id: event.id, title: event.title, start: start, end: max(WidgetWords.date(event.end) ?? start, start),
                             allDay: event.all_day ?? (event.start.count == 10), color: event.color)
            } } ?? old?.events,
            todos: answer.todos.map { Todo(id: $0.id.lowercased(), title: $0.title, due: WidgetWords.date($0.due_at)) }, todoCount: answer.todo_count, eventsAt: old?.at)
    }
}

// MARK: - The day, at a moment

extension WidgetDay {
    /// Today's events that aren't over, all-day ones first as a calendar has them.
    func today(at now: Date, calendar: Calendar = .current) -> [Event] {
        guard let next = calendar.date(byAdding: .day, value: 1, to: calendar.startOfDay(for: now)) else { return [] }
        return (events ?? []).filter { $0.end > now && $0.start < next }
            .sorted { ($0.allDay ? 0 : 1, $0.start, $0.id) < ($1.allDay ? 0 : 1, $1.start, $1.id) }
    }

    /// The next one to start today, or else the one that is on.
    func next(at now: Date, calendar: Calendar = .current) -> Event? {
        let timed = today(at: now, calendar: calendar).filter { !$0.allDay }
        return timed.first { $0.start > now } ?? timed.last
    }

    func isOld(at now: Date) -> Bool { now.timeIntervalSince(readAt) >= WidgetWords.old }

    /// When the widget has to change by itself: as events start and end, when the copy gets old, at midnight.
    func moments(after now: Date, calendar: Calendar = .current) -> [Date] {
        let midnight = calendar.date(byAdding: .day, value: 1, to: calendar.startOfDay(for: now))
        let times = (events ?? []).filter { !$0.allDay }.flatMap { [$0.start, $0.end] } + [readAt.addingTimeInterval(WidgetWords.old), midnight].compactMap { $0 }
        return Array(Set(times.filter { $0 > now }).sorted().prefix(12))
    }
}

/// The line under the count: a name that may be cut short, and a time that never is.
struct WidgetLine: Equatable, Sendable {
    var name: String?
    var rest: String
    var whole: String { (name ?? "") + rest }
}

enum WidgetWords {
    /// After an hour the second line says how old the copy is.
    static let old: TimeInterval = 3600

    static func count(_ count: Int) -> String { count == 0 ? "All clear" : count == 1 ? "1 thing needs you" : "\(count) things need you" }
    static func short(_ count: Int) -> String { count == 0 ? "All clear" : count == 1 ? "1 needs you" : "\(count) need you" }

    /// "Amara Reyes at 10 AM", "Next at 10 AM", "As of 7:40 AM".
    static func line(_ day: WidgetDay, at now: Date, names: Bool, calendar: Calendar = .current, locale: Locale = .current) -> WidgetLine {
        func clock(_ date: Date) -> String { Self.clock(date, calendar: calendar, locale: locale) }
        if day.isOld(at: now) {
            let today = calendar.isDate(day.readAt, inSameDayAs: now)
            return WidgetLine(rest: today ? "As of \(clock(day.readAt))" : "As of \(date(day.readAt, calendar: calendar, locale: locale, short: true))")
        }
        guard day.events != nil else { return WidgetLine(rest: date(now, calendar: calendar, locale: locale)) }
        guard let next = day.next(at: now, calendar: calendar) else { return WidgetLine(rest: "Nothing else today") }
        let name = names ? safe(next.title).map(lead) : nil
        if next.start > now { return name.map { WidgetLine(name: $0, rest: " at \(clock(next.start))") } ?? WidgetLine(rest: "Next at \(clock(next.start))") }
        return name.map { WidgetLine(name: $0, rest: " until \(clock(next.end))") } ?? WidgetLine(rest: "Busy until \(clock(next.end))")
    }

    /// "Amara Reyes" of "Amara Reyes, The Alder Hotel".
    static func lead(_ title: String) -> String {
        let first = title.components(separatedBy: CharacterSet(charactersIn: ",:|(")).first?.trimmingCharacters(in: .whitespaces) ?? ""
        return first.isEmpty ? title : first
    }

    static func status(_ need: WidgetDay.Need) -> String {
        switch need.kind {
        case "draft_email": need.hasDraft ? "Ready to send" : "Ready to write"
        case "question", "needs_input": "Your choice"
        case "needs_review": "Ready to look at"
        case "approval": need.signsIn ? "Needs you to sign in" : "Needs your yes"
        default: "Suggested"
        }
    }

    private static func noun(_ need: WidgetDay.Need) -> (one: String, many: String) {
        switch need.kind {
        case "draft_email": ("email", "emails")
        case "question", "needs_input": ("question", "questions")
        case "needs_review": ("result", "results")
        case "approval": ("approval", "approvals")
        default: ("suggestion", "suggestions")
        }
    }

    /// With names off: "2 emails, Ready to send".
    static func groups(_ needs: [WidgetDay.Need]) -> [(kind: String, words: String, status: String)] {
        var order: [String] = [], rows: [String: [WidgetDay.Need]] = [:]
        for need in needs {
            let key = noun(need).one + status(need)
            if rows[key] == nil { order.append(key) }
            rows[key, default: []].append(need)
        }
        return order.compactMap { key in
            guard let all = rows[key], let first = all.first else { return nil }
            let noun = noun(first)
            return (first.kind, "\(all.count) \(all.count == 1 ? noun.one : noun.many)", status(first))
        }
    }

    /// What a need is called with its name on.
    static func title(_ need: WidgetDay.Need) -> String {
        if let title = safe(need.title) { return title }
        let one = noun(need).one
        return ("aeiou".contains(one.prefix(1)) ? "An " : "A ") + one
    }

    /// No amounts, no phone numbers and no addresses on a screen others can see: a title with one in it is left out.
    static func safe(_ title: String?) -> String? {
        guard let title = title?.trimmingCharacters(in: .whitespacesAndNewlines), !title.isEmpty else { return nil }
        // Every kind of dash is one, and a date isn't a phone number.
        let plain = title.replacingOccurrences(of: #"\p{Pd}|\x{2212}"#, with: "-", options: .regularExpression)
            .replacingOccurrences(of: #"\b\d{4}-\d{2}-\d{2}\b"#, with: "date", options: .regularExpression)
        let money = "usd|eur|gbp|cad|aud|nzd|chf|jpy|inr|mxn|sek|nok|dkk"
        let held = [#"[$€£¥₹]\s?\d"#, #"\d\s?[$€£¥₹]"#, #"(?i)\b(\#(money))\s?\d"#,
                    #"(?i)\d\s?(k|m|mm|bn|thousand|million|billion)?\s?(\#(money)|dollars?|euros?|pounds?|francs?|bucks)\b"#,
                    #"(?i)\d\s?(k|bn|thousand|million|billion)\b"#, #"\b\d{1,3}(,\d{3})+\b"#,
                    #"\b\d{3}[-. ]\d{4}\b"#, #"(?:\d[\s().-]{0,2}){7,}"#, #"\S+@\S+\.\S+"#]
        return held.contains { plain.range(of: $0, options: .regularExpression) != nil } ? nil : title
    }

    // MARK: Times

    /// "10 AM", "1:30 PM", or "13:30" where clocks run to 24.
    static func clock(_ date: Date, calendar: Calendar = .current, locale: Locale = .current) -> String {
        var style = Date.FormatStyle.dateTime.hour()
        if calendar.component(.minute, from: date) != 0 || [.zeroToTwentyThree, .oneToTwentyFour].contains(locale.hourCycle) { style = style.minute() }
        style.timeZone = calendar.timeZone
        return date.formatted(style.locale(locale)).replacingOccurrences(of: "\u{202F}", with: " ")
    }

    /// "Tuesday, January 5", or "Jan 5".
    static func date(_ date: Date, calendar: Calendar = .current, locale: Locale = .current, short: Bool = false) -> String {
        var style = short ? Date.FormatStyle.dateTime.month(.abbreviated).day() : Date.FormatStyle.dateTime.weekday(.wide).month(.wide).day()
        style.timeZone = calendar.timeZone
        return date.formatted(style.locale(locale))
    }

    /// A moment, or the start of a bare day here.
    static func date(_ text: String?, calendar: Calendar = .current) -> Date? {
        guard let text, !text.isEmpty else { return nil }
        if text.count == 10 {
            let parts = text.split(separator: "-").compactMap { Int($0) }
            return parts.count == 3 ? calendar.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2])) : nil
        }
        if let date = try? Date(text, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true)) { return date }
        if let date = try? Date(text, strategy: .iso8601) { return date }
        // Postgres writes microseconds, and sometimes a space for the T.
        let tidy = text.replacingOccurrences(of: " ", with: "T").replacingOccurrences(of: #"\.\d+"#, with: "", options: .regularExpression)
        return try? Date(tidy, strategy: .iso8601)
    }
}

// MARK: - A to-do checked off here

/// A press on a box, until the next read says the same.
struct WidgetTick: Codable, Equatable, Sendable {
    enum State: String, Codable, Sendable { case done, failed }
    let state: State
    let at: Date

    /// A checked one stays a moment, then the next one takes its place. "Not saved" stays longer.
    static let stays: TimeInterval = 4
    static let warns: TimeInterval = 30
}

extension WidgetDay {
    struct Row: Equatable, Sendable { let todo: Todo; let done: Bool; let failed: Bool }

    func rows(_ ticks: [String: WidgetTick], at now: Date) -> [Row] {
        todos.compactMap { todo in
            // What was read after the press knows better.
            guard let tick = ticks[todo.id], tick.at >= todosAt ?? readAt else { return Row(todo: todo, done: false, failed: false) }
            let age = now.timeIntervalSince(tick.at)
            switch tick.state {
            case .done: return age < WidgetTick.stays ? Row(todo: todo, done: true, failed: false) : nil
            case .failed: return Row(todo: todo, done: false, failed: age < WidgetTick.warns)
            }
        }
    }
}

// MARK: - A recording that runs

/// The recording that runs in the app. The phone counts the time itself.
struct WidgetRecording: Codable, Equatable, Sendable {
    /// As if it had never been paused.
    let since: Date
    /// How long it is, while it is paused.
    let paused: TimeInterval?
    /// When the app last said so: an app that was closed can't say it has ended.
    var beat: Date

    /// A paused app sleeps, and says nothing for longer.
    var ends: Date { beat.addingTimeInterval(paused == nil ? 180 : 2 * 3600) }
    func runs(at now: Date) -> Bool { now < ends }

    static func clock(_ seconds: TimeInterval) -> String {
        let all = max(0, Int(seconds)), hours = all / 3600
        return hours > 0 ? String(format: "%d:%02d:%02d", hours, all / 60 % 60, all % 60) : String(format: "%d:%02d", all / 60, all % 60)
    }
}

// MARK: - Where a press goes

enum WidgetLink: Equatable {
    case agent
    case need(String)
    case event(String, on: Date)
    case day
    case todo(String)

    func url(in space: String?) -> URL {
        var parts = URLComponents()
        parts.scheme = "dial8"
        var items: [URLQueryItem] = []
        switch self {
        case .agent: parts.host = "agent"
        case .day: parts.host = "day"
        case .need(let id): parts.host = "needs"; items = [URLQueryItem(name: "id", value: id)]
        case .event(let id, let date): parts.host = "event"; items = [URLQueryItem(name: "id", value: id), URLQueryItem(name: "on", value: String(Int(date.timeIntervalSince1970)))]
        case .todo(let id): parts.host = "todo"; items = [URLQueryItem(name: "id", value: id)]
        }
        if let space { items.append(URLQueryItem(name: "space", value: space)) }
        // A plus in an id stays a plus.
        if !items.isEmpty {
            parts.queryItems = items
            parts.percentEncodedQuery = parts.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B")
        }
        return parts.url ?? URL(string: "dial8://agent")!
    }

    /// The link and the space it belongs to.
    static func read(_ url: URL) -> (link: WidgetLink, space: UUID?)? {
        guard let scheme = url.scheme, ["dial8", "dial8-dev"].contains(scheme), let parts = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return nil }
        func value(_ name: String) -> String? { parts.queryItems?.first { $0.name == name }?.value.flatMap { $0.isEmpty ? nil : $0 } }
        let space = value("space").flatMap(UUID.init)
        switch url.host {
        case "agent": return (.agent, space)
        case "day": return (.day, space)
        case "needs": return value("id").map { (.need($0), space) }
        case "todo": return value("id").map { (.todo($0), space) }
        case "event":
            guard let id = value("id"), let on = value("on").flatMap(TimeInterval.init) else { return nil }
            return (.event(id, on: Date(timeIntervalSince1970: on)), space)
        default: return nil
        }
    }
}
