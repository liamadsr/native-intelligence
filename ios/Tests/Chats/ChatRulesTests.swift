import Foundation

@main
enum ChatRulesTests {
    static func main() {
        var failed = 0
        func check(_ what: String, _ ok: Bool) { if !ok { failed += 1; print("FAIL: \(what)") } }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "America/New_York")!
        func at(_ day: Int, _ hour: Int, _ minute: Int = 0) -> Date { calendar.date(from: DateComponents(year: 2027, month: 1, day: day, hour: hour, minute: minute))! }
        let now = at(5, 0, 30)
        let chats: [(String, Date?)] = [("no date", nil), ("old", at(1, 9)), ("late last night", at(4, 23, 59)), ("just now", at(5, 0, 10)), ("yesterday morning", at(4, 8)), ("the clock ran ahead", at(5, 1))]
        let days = ChatRules.days(chats, at: { $0.1 }, now: now, calendar: calendar)
        check("three days, newest first", days.map(\.title) == ["Today", "Yesterday", "Earlier"])
        check("today", days[0].chats.map(\.0) == ["the clock ran ahead", "just now"])
        check("a day ends at midnight", days[1].chats.map(\.0) == ["late last night", "yesterday morning"])
        check("without a date it is last", days[2].chats.map(\.0) == ["old", "no date"])
        check("an empty day isn't shown", ChatRules.days([chats[1]], at: { $0.1 }, now: now, calendar: calendar).map(\.title) == ["Earlier"])
        check("the start of a word", ChatRules.matches("Valentine’s week, day by day", "val week"))
        check("accents and capitals", ChatRules.matches("Café orders", "CAFE"))
        check("not the middle of a word", !ChatRules.matches("Valentine’s week", "tine"))
        check("every word", !ChatRules.matches("The spring page", "spring tulips"))
        check("nothing asked", ChatRules.matches("The spring page", "  "))
        print(failed == 0 ? "chats: all passed" : "chats: \(failed) failed")
        exit(failed == 0 ? 0 : 1)
    }
}
