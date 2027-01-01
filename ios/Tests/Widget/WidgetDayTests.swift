import Foundation

@main
enum WidgetDayTests {
    static func main() {
        var failed = 0
        func check(_ what: String, _ ok: Bool) { if !ok { failed += 1; print("FAIL: \(what)") } }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "America/New_York")!
        let us = Locale(identifier: "en_US")
        func at(_ hour: Int, _ minute: Int = 0, day: Int = 5) -> Date { calendar.date(from: DateComponents(year: 2027, month: 1, day: day, hour: hour, minute: minute))! }
        func event(_ id: String, _ title: String?, _ start: Date, _ end: Date, allDay: Bool = false) -> WidgetDay.Event { .init(id: id, title: title, start: start, end: end, allDay: allDay, color: nil) }
        let todos = (1...4).map { WidgetDay.Todo(id: "t\($0)", title: "To-do \($0)", due: nil) }
        var day = WidgetDay(workspace: "w", agentName: "Joseph", readAt: at(8), count: 4, needs: [], events: [
            event("b", "Repairs with Theo", at(13), at(14, 30)), event("a", "Amara Reyes, The Alder Hotel", at(10), at(11)),
            event("c", "Market", at(0), at(0, day: 6), allDay: true), event("d", "Nora", at(9, day: 6), at(10, day: 6))], todos: todos, todoCount: 4)
        func line(_ now: Date, _ names: Bool = true) -> String { WidgetWords.line(day, at: now, names: names, calendar: calendar, locale: us).whole }

        check("the next event", line(at(8, 14)) == "Amara Reyes at 10 AM")
        check("names off", line(at(8, 14), false) == "Next at 10 AM")
        check("old after an hour", line(at(9)) == "As of 8 AM")
        day.readAt = at(10)
        check("one that has started isn't next", line(at(10, 30)) == "Repairs with Theo at 1 PM")
        day.readAt = at(13)
        check("the one that is on", line(at(13, 30)) == "Repairs with Theo until 2:30 PM")
        check("the one that is on, names off", line(at(13, 30), false) == "Busy until 2:30 PM")
        day.readAt = at(15)
        check("nothing left", line(at(15, 1)) == "Nothing else today")
        check("old since another day", line(at(7, day: 6)) == "As of Jan 5")
        check("the day after, by itself", day.next(at: at(7, day: 6), calendar: calendar)?.id == "d")
        check("today, all day first", day.today(at: at(8), calendar: calendar).map(\.id) == ["c", "a", "b"])
        day.readAt = at(8)
        check("when it changes", day.moments(after: at(8), calendar: calendar).prefix(3) == [at(9), at(10), at(11)])
        check("at midnight too", day.moments(after: at(8), calendar: calendar).contains(at(0, day: 6)))
        var bare = day
        bare.events = nil
        check("no calendar", WidgetWords.line(bare, at: at(8), names: true, calendar: calendar, locale: us).whole == "Tuesday, January 5")

        check("events kept since this morning", day.eventsKept(at: at(15), calendar: calendar)?.events.count == 4)
        check("not since another day", day.eventsKept(at: at(7, day: 6), calendar: calendar) == nil)
        check("a recording just said it runs", WidgetRecording(since: at(8), paused: nil, beat: at(8)).runs(at: at(8, 2)))

        check("counts", [0, 1, 4].map(WidgetWords.count) == ["All clear", "1 thing needs you", "4 things need you"])
        for bad in ["Pay $4,800 to Nora", "Send €20", "Quote for 4,800 dollars", "USD 300 refund", "Call 555-0142", "Call (212) 555 0142", "Ring +44 20 7946 0958", "Write to nora@whitfield.example", "Call 415–555–0123", "Call 555\u{2011}0123", "Call 5551234", "Ring 612 345 678", "Ring 22 33 44 55", "Pay 500 CHF", "A 1.2 million dollar deal", "1.2M USD", "Pay 10k", "Pay 2,400"] { check("left out: \(bad)", WidgetWords.safe(bad) == nil) }
        for fine in ["Send Nora the wedding quote", "Pick a time for Larkspur", "Invoice 1042", "Plan for 2027-01-05", "Table 4 at 7", "Level 3 meeting", "12 tables on Friday", "Meet at 10:30"] { check("stays: \(fine)", WidgetWords.safe(fine) == fine) }
        let mail = WidgetDay.Need(id: "1", kind: "draft_email", title: "Pay $20"), ask = WidgetDay.Need(id: "2", kind: "needs_input", title: "When?"), yes = WidgetDay.Need(id: "3", kind: "approval", title: "Call 555-0142")
        check("a title with an amount", WidgetWords.title(mail) == "An email" && WidgetWords.title(yes) == "An approval")
        check("groups", WidgetWords.groups([mail, ask, mail]).map { "\($0.words), \($0.status)" } == ["2 emails, Ready to send", "1 question, Your choice"])
        check("a sign-in", WidgetWords.status(.init(id: "4", kind: "approval", title: "", signsIn: true)) == "Needs you to sign in")

        let ticks = ["t1": WidgetTick(state: .done, at: at(8, 5)), "t2": WidgetTick(state: .failed, at: at(8, 5)), "t3": WidgetTick(state: .done, at: at(7))]
        check("checked", day.rows(ticks, at: at(8, 5)).map(\.done) == [true, false, false, false])
        check("not saved", day.rows(ticks, at: at(8, 5)).map(\.failed) == [false, true, false, false])
        check("then the next one", day.rows(ticks, at: at(8, 6)).map(\.todo.id) == ["t2", "t3", "t4"])
        var behind = day
        behind.readAt = at(9)
        behind.todosAt = at(8)
        check("a to-do list older than the press", behind.rows(ticks, at: at(8, 6)).map(\.todo.id) == ["t2", "t3", "t4"])
        check("the warning goes", !day.rows(ticks, at: at(8, 6)).contains { $0.failed })

        let id = "AAMk+x/y=&?#é"
        for link in [WidgetLink.agent, .day, .need("draft:\(id)"), .event(id, on: at(10)), .todo("7")] {
            let back = WidgetLink.read(link.url(in: "00000000-0000-4000-8000-000000000001"))
            check("there and back: \(link)", back?.link == link && back?.space != nil)
        }
        check("the recorder's own link isn't one of these", WidgetLink.read(URL(string: "dial8://capture")!) == nil)
        check("a link from elsewhere", WidgetLink.read(URL(string: "https://agent")!) == nil && WidgetLink.read(URL(string: "dial8://needs")!) == nil)

        let json = #"{"workspace_id":"W","agent_name":null,"read_at":"2027-01-05T13:00:00.123Z","count":21,"needs":[{"id":"draft:1","source":"draft","kind":"draft_email","title":"Answer Nora","has_draft":true,"signs_in":false}],"events":null,"todos":[{"id":"T1","title":"Ribbon","due_at":null}],"todo_count":7}"#
        var kept = day
        kept.workspace = "w"
        let read = WidgetDay(answer: Data(json.utf8), kept: kept)
        check("the server's answer", read?.count == 21 && read?.needs.first?.id == "draft:1" && read?.todos.first?.id == "t1" && read?.todoCount == 7)
        check("a calendar that couldn't be read stays", read?.events == kept.events)
        kept.workspace = "other"
        check("not another space's", WidgetDay(answer: Data(json.utf8), kept: kept)?.events == nil)
        check("not an answer", WidgetDay(answer: Data("{}".utf8), kept: nil) == nil)
        let events = json.replacingOccurrences(of: #""events":null"#, with: ##""events":[{"id":"e","title":null,"start":"2027-01-05","end":"2027-01-06","all_day":true,"color":null},{"id":"f","title":"x","start":"2027-01-05T10:00:00-05:00","end":"2027-01-05T11:00:00-05:00","all_day":false,"color":"#112233"}]"##)
        check("its events", WidgetDay(answer: Data(events.utf8), kept: nil)?.events?.map(\.allDay) == [true, false])

        check("how long", [768, 3725, 5].map { WidgetRecording.clock($0) } == ["12:48", "1:02:05", "0:05"])
        let recording = WidgetRecording(since: at(8), paused: nil, beat: at(8))
        check("an app that was closed", recording.runs(at: at(8, 2)) && !recording.runs(at: at(8, 4)) && WidgetRecording(since: at(8), paused: 60, beat: at(8)).runs(at: at(8, 30)))
        print(failed == 0 ? "widget: all passed" : "widget: \(failed) failed")
        exit(failed == 0 ? 0 : 1)
    }
}
