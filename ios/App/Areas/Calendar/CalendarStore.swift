import Foundation

struct CalendarEvent: Decodable, Identifiable, Equatable {
    struct Guest: Decodable, Equatable {
        let email: String?
        let name: String?
        let isOrganizer: Bool?
        let responseStatus: String?
        var shown: String { name.flatMap { $0.isEmpty ? nil : $0 } ?? email ?? "Guest" }
    }

    let id: String
    let title: String?
    let description: String?
    let start: String?
    let end: String?
    let location: String?
    let attendees: [String]?
    let attendeeDetails: [Guest]?
    let isAllDay: Bool?
    let status: String?
    let htmlLink: String?
    let organizer: String?
    let conferenceUrl: String?
    let accountId: String?
    let accountEmail: String?
    let accountColor: String?
    let calendarId: String?
    let source: String?
    let provider: String?
    let transparent: Bool?

    var name: String { title.flatMap { $0.isEmpty ? nil : $0 } ?? "Untitled" }
    var allDay: Bool { isAllDay == true || start?.count == 10 }
    var span: CalendarRules.Span? {
        guard let from = CalendarRules.date(start) else { return nil }
        let to = CalendarRules.date(end) ?? from
        return CalendarRules.Span(start: from, end: max(to, from))
    }

    /// Everyone else who is asked. Rooms count too: they are guests to the calendar.
    var guests: [Guest] {
        let all = attendeeDetails ?? (attendees ?? []).map { Guest(email: $0, name: nil, isOrganizer: nil, responseStatus: nil) }
        return all.filter { $0.email?.lowercased() != accountEmail?.lowercased() }
    }

    /// Set up by the person: only then does a change reach everyone.
    var isMine: Bool {
        guard let me = accountEmail?.lowercased() else { return guests.isEmpty }
        let by = attendeeDetails?.first { $0.isOrganizer == true }?.email ?? organizer.flatMap { $0.contains("@") ? $0 : nil }
        return by.map { $0.lowercased() == me } ?? guests.isEmpty
    }

    func isOn(_ day: Date) -> Bool {
        guard let span, let next = Calendar.current.date(byAdding: .day, value: 1, to: day) else { return false }
        return span.start < next && (span.end > day || (span.end == span.start && span.start >= day))
    }

    func moved(to span: CalendarRules.Span) -> CalendarEvent {
        CalendarEvent(id: id, title: title, description: description, start: span.start.formatted(.iso8601), end: span.end.formatted(.iso8601), location: location, attendees: attendees,
                      attendeeDetails: attendeeDetails, isAllDay: isAllDay, status: status, htmlLink: htmlLink, organizer: organizer, conferenceUrl: conferenceUrl, accountId: accountId,
                      accountEmail: accountEmail, accountColor: accountColor, calendarId: calendarId, source: source, provider: provider, transparent: transparent)
    }
}

/// The person's calendars, read a month at a time and kept while the app runs.
@MainActor
final class CalendarStore: ObservableObject {
    static let shared = CalendarStore()

    /// The day the calendar stands on. The month sets it, the day page follows.
    @Published var day = Calendar.current.startOfDay(for: Date())
    @Published private var months: [Date: [CalendarEvent]] = [:]
    @Published private(set) var problem: String?
    /// When each month last came.
    private var reads: [Date: Date] = [:]
    private var space: UUID?
    private var reading: Set<Date> = []
    /// Goes up when everything is forgotten: what was being read then is thrown away.
    private var round = 0

    private init() {}

    func forget() {
        round += 1
        space = nil
        months = [:]
        reading = []
        problem = nil
        oneSignIn = false
        day = Calendar.current.startOfDay(for: Date())
    }

    private func month(of date: Date) -> Date { Calendar.current.dateInterval(of: .month, for: date)?.start ?? date }

    func has(_ date: Date) -> Bool { months[month(of: date)] != nil }
    func readAt(_ date: Date) -> Date? { has(date) ? reads[month(of: date)] : nil }

    func events(on date: Date) -> [CalendarEvent] {
        let day = Calendar.current.startOfDay(for: date)
        // An event over the turn of a month is in both.
        return (months[month(of: day)] ?? []).filter { $0.isOn(day) }.sorted { ($0.span?.start ?? .distantPast, $0.name) < ($1.span?.start ?? .distantPast, $1.name) }
    }

    func event(_ id: String, near date: Date) -> CalendarEvent? {
        months[month(of: date)]?.first { $0.id == id } ?? months.values.lazy.flatMap { $0 }.first { $0.id == id }
    }

    /// What comes after today in a month, soonest first.
    func coming(in date: Date) -> [CalendarEvent] {
        let first = month(of: date), from = max(Date(), first)
        // An event over the turn of a month is listed in the month it starts in.
        return (months[first] ?? []).filter { event in event.span.map { $0.start >= from && month(of: $0.start) == first } ?? false }.sorted { ($0.span?.start ?? .distantPast) < ($1.span?.start ?? .distantPast) }
    }

    /// Reads the month a day is in, and the next or last one where the day's week runs into it.
    func load(_ date: Date) async {
        if AppAPI.workspace != space {
            space = AppAPI.workspace
            months = [:]
            reading = []
            oneSignIn = false
        }
        if !oneSignIn { await readSignIns() }
        let wanted = Set(([date] + CalendarRules.week(of: date)).map(month))
        await withTaskGroup(of: Void.self) { group in
            for month in wanted { group.addTask { await self.read(month) } }
        }
    }

    private func read(_ month: Date) async {
        guard let end = Calendar.current.date(byAdding: .month, value: 1, to: month) else { return }
        // Someone else is reading it: what they get is the answer here too, unless they gave up.
        while !reading.insert(month).inserted {
            do { try await Task.sleep(for: .milliseconds(80)) } catch { return }
            if !reading.contains(month), months[month] != nil || problem != nil { return }
        }
        struct Answer: Decodable { let events: [CalendarEvent]? }
        let from = space, asked = round
        defer { if from == space, asked == round { reading.remove(month) } }
        do {
            let answer: Answer = try await AppAPI.call("GET", "/api/calendar/events", query: [
                "timeMin": month.formatted(.iso8601), "timeMax": end.formatted(.iso8601), "maxResults": "500", "workspaceId": from?.uuidString.lowercased()])
            guard from == AppAPI.workspace, asked == round else { return }
            reads[month] = .now
            months[month] = (answer.events ?? []).filter { $0.status != "cancelled" }
            problem = nil
        } catch is CancellationError {
        } catch let error as URLError where error.code == .cancelled {
        } catch { problem = AppAPI.words(error) }
    }

    // MARK: - Changing

    /// One sign-in of each kind, so far as known.
    @Published private var oneSignIn = false

    /// Whether the server can change an event: it writes to the main calendar of one sign-in, Google before
    /// Outlook, so an event from another calendar, or one the Mac's calendar app lent, can only be read.
    func canChange(_ event: CalendarEvent) -> Bool {
        guard event.source != "local_exchange", event.provider != "local_exchange", event.isMine else { return false }
        // The server isn't told which sign-in an event is from: with two of them it could change the wrong copy.
        guard oneSignIn else { return false }
        if let calendar = event.calendarId?.lowercased(), calendar != "primary", event.provider == "google", calendar != event.accountEmail?.lowercased() { return false }
        if event.provider == "microsoft", months.values.contains(where: { $0.contains { $0.provider == "google" } }) { return false }
        return true
    }

    private func readSignIns() async {
        struct Status: Decodable {
            struct Account: Decodable { let provider: String?; let capability: String? }
            let accounts: [Account]?
        }
        guard let status: Status = try? await AppAPI.call("GET", "/api/oauth/status") else { return }
        let calendars = (status.accounts ?? []).filter { $0.capability == "calendar" || $0.capability == "both" }
        oneSignIn = Set(calendars.compactMap(\.provider)).allSatisfy { provider in calendars.filter { $0.provider == provider }.count == 1 }
    }

    func canMove(_ event: CalendarEvent) -> Bool { canChange(event) && !event.allDay }

    /// Moves it, with the way back.
    func move(_ event: CalendarEvent, to span: CalendarRules.Span) async -> Bool {
        guard let old = event.span else { return false }
        do {
            let notice = try await write(event, span)
            let clock = CalendarRules.clock(span.start), day = CalendarRules.day(span.start)
            Toasts.shared.show(notice ?? (day == "Today" ? "Moved to \(clock)" : "Moved to \(day == "Tomorrow" ? "tomorrow" : day) at \(clock)"), undo: { [weak self] in
                do {
                    _ = try await self?.write(event.moved(to: span), old)
                    Toasts.shared.show("Back at \(CalendarRules.clock(old.start))")
                } catch { Toasts.shared.show(AppAPI.words(error)) }
            })
            return true
        } catch {
            Toasts.shared.show(AppAPI.words(error))
            return false
        }
    }

    private func write(_ event: CalendarEvent, _ span: CalendarRules.Span) async throws -> String? {
        struct Answer: Decodable { let notice: String? }
        let answer: Answer = try await AppAPI.call("PATCH", "/api/calendar/events", body: ["eventId": event.id, "start": span.start.formatted(.iso8601), "end": span.end.formatted(.iso8601)])
        let new = event.moved(to: span)
        for (month, events) in months { months[month] = events.filter { $0.id != event.id } }
        for month in Set([span.start, span.end].map(month)) where months[month] != nil { months[month]?.append(new) }
        return answer.notice
    }

    /// Takes it off the calendar. There is no way back.
    func callOff(_ event: CalendarEvent) async -> Bool {
        do {
            let _: AppAPI.Done = try await AppAPI.call("DELETE", "/api/calendar/events", query: ["eventId": event.id])
            for (month, events) in months { months[month] = events.filter { $0.id != event.id } }
            Toasts.shared.show("Called off")
            return true
        } catch {
            Toasts.shared.show(AppAPI.words(error))
            return false
        }
    }
}
