import Foundation

@main
enum BrowserTests {
    static var failures = 0
    static func check(_ ok: Bool, _ what: String, line: Int = #line) {
        if ok { return }
        failures += 1
        print("✗ line \(line): \(what)")
    }

    static func main() {
        tickets(); page(); retries(); places(); rings(); spots(); keys()
        if failures > 0 { print("\(failures) failed"); exit(1) }
        print("browser rules: all passed")
    }

    static func tickets() {
        func ticket(_ url: String?, _ token: String? = "secret-pass") -> BrowserTicket? { BrowserTicket(viewer: url, token: token, control: nil) }
        let good = ticket("wss://abc123.hub.example/viewer")
        check(good?.origin == "wss://abc123.hub.example", "the one place it may reach")
        check(good?.control == false, "no word on driving is no driving")
        check(ticket("wss://abc.hub.example:443/viewer") != nil, "the usual port by name")
        for bad in ["ws://abc.hub.example/viewer", "https://abc.hub.example/viewer", "wss://abc.hub.example/other", "wss://abc.hub.example/viewer?t=1",
                    "wss://a:b@abc.hub.example/viewer", "wss://abc.hub.example:4000/viewer", "wss://10.0.0.1/viewer", "wss://localhost/viewer",
                    "wss://printer.local/viewer", "wss://a'b.example/viewer", "wss://[::1]/viewer", "wss://abc.hub.example/viewer#x", "", "nonsense"] {
            check(ticket(bad) == nil, "refused: \(bad)")
        }
        check(ticket(nil) == nil && ticket("wss://a.example/viewer", "") == nil && ticket("wss://a.example/viewer", nil) == nil, "nothing missing")
        check(!"\(good!)".contains("secret") && !String(reflecting: good!).contains("secret"), "the pass is never printed")
    }

    static func page() {
        let html = BrowserScreenPage.html(app: URL(string: "https://app.example")!, origin: "wss://abc.hub.example", nonce: "n1", script: "go()", style: "")
        check(html.contains("default-src 'none'") && html.contains("connect-src wss://abc.hub.example;"), "reaches one place")
        check(html.contains("script-src 'nonce-n1' https://app.example/cloud-browser/rfb.mjs;"), "runs two things")
        check(!html.contains("unsafe-eval"), "nothing looser")
    }

    static func retries() {
        check(BrowserRetry.after(code: 1006, failures: 0) == .again(after: 1), "first")
        check(BrowserRetry.after(code: 1006, failures: 5) == .again(after: 30), "last")
        check(BrowserRetry.after(code: 1006, failures: 6) == .stop(BrowserRetry.unreachable), "then it says so")
        check(BrowserRetry.after(code: 4408, failures: 0) == .again(after: 0), "a pass that ran out")
        check(BrowserRetry.after(code: 4408, failures: 2) == .again(after: 4), "not over and over")
        if case .stop = BrowserRetry.after(code: 4429, failures: 0) {} else { check(false, "too many") }
    }

    static func places() {
        let idle = BrowserState(status: .running), busy = BrowserState(status: .running, busy: true), mine = BrowserState(status: .running, driving: true)
        var p = BrowserPlace()
        p.now(idle)
        check(p.window == .none, "a browser with nothing going on stays out of the way")
        p.now(busy)
        check(p.window == .small && p.byItself, "work brings it up")
        check(!p.mayLeave, "it stays while the work goes on")
        p.now(idle)
        check(p.window == .small && p.mayLeave, "and may go after")
        p.left()
        check(p.window == .none, "gone")

        var q = BrowserPlace()
        q.now(mine)
        check(q.window == .away && q.line, "still driving after the app was closed: the line says so")

        p.now(busy); p.putAway()
        check(p.window == .away && p.line, "put away leaves the line")
        p.now(idle)
        check(!p.line && p.window == .away, "no line without work")
        p.now(busy)
        check(p.window == .away && p.line, "the next job doesn't bring it back up")
        p.shown()
        check(p.window == .small && !p.line, "show it")
        p.now(idle)
        check(!p.mayLeave, "asked for, so it stays")
        p.left()
        check(p.window == .small, "still there")

        p.putAway(); p.asked()
        check(p.window == .small, "the agent asks for it to be seen")
        p.now(mine); p.hidden()
        check(p.window == .small, "never from under the person's hands")
        p.now(idle); p.hidden()
        check(p.window == .none, "hidden")

        p.now(busy); p.putAway(); p.now(BrowserState(status: .stopped)); p.now(busy)
        check(p.window == .small, "a new stretch comes up again")
        p.down()
        check(p.window == .none && !p.state.isUp, "down")
        p.asked(); p.now(BrowserState(status: .stopped))
        check(p.window == .small, "asked for and asleep: it stays, to be woken")
        p.now(BrowserState(status: .stopping))
        check(p.window == .small, "stopping changes nothing yet")
    }

    static func rings() {
        let space = UUID()
        check(BrowserPlace.isHere(nil, space: space) && BrowserPlace.isHere("", space: nil), "no space named")
        check(BrowserPlace.isHere(space.uuidString.lowercased(), space: space) && BrowserPlace.isHere(space.uuidString, space: space), "this one")
        check(!BrowserPlace.isHere(UUID().uuidString, space: space) && !BrowserPlace.isHere(space.uuidString, space: nil), "another one")
        let person = UUID(uuidString: "ABCDEF00-0000-4000-8000-000000000001")!
        check(BrowserPlace.topic(person: person) == "browser-cmd:abcdef00-0000-4000-8000-000000000001:computer", "the website's topic")
    }

    static func spots() {
        func drop(_ from: BrowserSpot, _ x: Double, _ y: Double) -> BrowserSpot { from.dropped(x: x, y: y, width: 370, window: 188, room: 400) }
        check(drop(BrowserSpot(), -150, -60) == BrowserSpot(left: true, up: 60), "over to the left, higher")
        check(drop(BrowserSpot(), -40, 0) == BrowserSpot(), "back to its side")
        check(drop(BrowserSpot(left: true, up: 60), 160, 500) == BrowserSpot(), "to the right, no lower than its place")
        check(drop(BrowserSpot(), 0, -900).up == 400, "no higher than the page")
        check(BrowserSpot().dropped(x: 0, y: -50, width: 370, window: 188, room: -20).up == 0, "no room at all")
    }

    static func keys() {
        check(BrowserKeys.codes("aZ1@ ") == [0x61, 0x5A, 0x31, 0x40, 0x20], "plain letters")
        check(BrowserKeys.codes("é") == [0xE9], "Latin letters")
        check(BrowserKeys.codes("€ж") == [0x0100_20AC, 0x0100_0436], "others by their number")
        check(BrowserKeys.codes("a\r\nb\tc\n") == [0x61, 0xFF0D, 0x62, 0xFF09, 0x63, 0xFF0D], "return and tab")
        check(BrowserKeys.codes("\u{07}\u{7F}\u{85}").isEmpty, "nothing from control characters")
    }
}
