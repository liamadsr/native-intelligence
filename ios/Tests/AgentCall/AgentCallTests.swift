import Foundation

@main
enum AgentCallTests {
    static var failures = 0
    static func check(_ ok: Bool, _ what: String, line: Int = #line) {
        if ok { return }
        failures += 1
        print("✗ line \(line): \(what)")
    }

    static func main() {
        sentences(); echo(); turnEnd(); meansSend(); money(); decide(); cards(); cardWords()
        if failures > 0 { print("\(failures) failed"); exit(1) }
        print("agent call rules: all passed")
    }

    static func sentences() {
        var s = SentenceStream()
        check(s.push("Three things. Nora’s qu") == ["Three things."], "a whole sentence comes out, the open one waits")
        check(s.push("Three things. Nora’s quote is written. By") == ["Nora’s quote is written."], "then the next, once the one after it starts")
        check(s.push("Three things. Nora’s quote is written. By") == [], "nothing twice")
        check(s.finish("Three things. Nora’s quote is written. Bye") == ["Bye"], "the rest at the end")
        check(SentenceStream.sentences("It’s $4,800.50 for Dr. Hale at 2 p.m. today.", final: true).count == 1, "prices and short forms don’t end a sentence")
        check(SentenceStream.sentences("## Today\n- **Call** [Marcus](https://x.example/a)\n```\ncode. here.\n```\n| a | b |\nDone.", final: true) == ["Today", "Call Marcus", "Done."], "markdown, code and tables")
        var held = SentenceStream()
        check(held.push("Look at [the pa") == [], "an open link is held back")
        check(SentenceStream.sentences("", final: true).isEmpty, "nothing from nothing")
        // Growing character by character says exactly what the whole says.
        let full = "Hi there. I moved **Marcus** to 8 AM. See [the day](https://x.example). Anything else?"
        var grow = SentenceStream(); var out: [String] = []
        for i in 1...full.count { out += grow.push(String(full.prefix(i))) }
        out += grow.finish(full)
        check(out == SentenceStream.sentences(full, final: true), "streamed equals whole: \(out)")
    }

    static func echo() {
        let now = Date()
        var g = EchoGuard()
        g.note("Marcus wants Thursday at seven.", at: now)
        check(g.isEcho("wants Thursday at seven", at: now), "its own words, in order")
        check(!g.isEcho("tell him eight works better", at: now), "the person’s words")
        check(!g.isEcho("wants Thursday at seven", at: now.addingTimeInterval(20)), "long ago isn’t an echo")
        check(!EchoGuard().isEcho("hello", at: now), "nothing said, no echo")
        check(!g.isEcho("", at: now), "silence")
        g.quiet(at: now)
        check(g.isEcho("Thursday at seven", at: now.addingTimeInterval(0.5)), "its last words, still in the room")
        check(!g.isEcho("Thursday", at: now.addingTimeInterval(1.5)), "a short answer with its own words in it is an answer")
    }

    static func turnEnd() {
        let now = Date()
        var t = TurnEnd()
        check(!t.isOver(at: now), "nothing said, nothing over")
        t.heard("what needs me", at: now)
        check(!t.isOver(at: now.addingTimeInterval(1)), "a breath isn’t the end")
        t.heard("what needs me today", at: now.addingTimeInterval(1))
        check(!t.isOver(at: now.addingTimeInterval(2)), "more words start the wait again")
        t.heard("what needs me today", at: now.addingTimeInterval(2))
        check(t.isOver(at: now.addingTimeInterval(2.3)), "the same words don’t")
        t.reset()
        check(!t.isOver(at: now.addingTimeInterval(9)), "a new turn starts empty")
    }

    static func meansSend() {
        for yes in ["Send it.", "send it", "Yes, send it.", "OK, send it now", "Go ahead and send it!", "Send that", "Okay send it please", "Looks good, send it"] {
            check(SendByVoice.means(yes), "means send: \(yes)")
        }
        for no in ["Don’t send it", "Send it tomorrow", "Do not send it", "Say I loved the barn and send it", "Did you send it?", "Send it to Marcus instead", "Yes", "", "Never send it", "Why would I send it", "send it later"] {
            check(!SendByVoice.means(no), "is not send: \(no)")
        }
    }

    static func money() {
        for yes in ["Here’s the quote: $4,800", "that’s 640 dollars", "invoice 1042 is attached", "please pay by Friday", "€20", "a deposit holds the date", "5k", "500$", "500 €", "five hundred dollars", "1 million dollars", "CHF 200", "the price is 500", "the fee would be 80", "200 chf", "twenty-five euros", "two grand"] {
            check(SendByVoice.hasMoney(yes), "money: \(yes)")
        }
        for no in ["See you Thursday at 8", "Theo drives on the 12th", "14 tables and an arch", "Thanks for the kind words", "display the billboard", "five hundred roses", "a thousand thanks"] {
            check(!SendByVoice.hasMoney(no), "no money: \(no)")
        }
    }

    static func decide() {
        let nora = [(address: "Nora@whitfield.example", name: Optional("Nora Whitfield"))]
        check(SendByVoice.decide(recipients: nora, subject: "Friday", body: "See you then", known: ["nora@whitfield.example"]) == .send, "someone they write to")
        check(SendByVoice.decide(recipients: nora, subject: "Friday", body: "See you then", known: []) == .needsPress(.newPerson("Nora")), "someone new")
        check(SendByVoice.decide(recipients: nora, subject: "Friday", body: "See you then", known: nil) == .needsPress(.unchecked), "couldn’t check")
        check(["That’s all.", "No, that's all, thanks", "Okay, bye", "Hang up"].allSatisfy(meansGoodbye), "the end of a call")
        check(!["That’s all I know about her", "Hang up the wreath", "Is that all?", "Say bye to Nora", "Thanks", "OK"].contains(where: meansGoodbye), "not the end of a call")
        check(SendByVoice.decide(recipients: [], subject: "", body: "", known: []) == .needsPress(.unchecked), "nobody")
        check(SendByVoice.decide(recipients: nora, subject: "Your quote", body: "It’s $4,800", known: ["nora@whitfield.example"]) == .needsPress(.money), "money, even to someone known")
        let two = nora + [(address: "new@person.example", name: nil)]
        check(SendByVoice.decide(recipients: two, subject: "Hi", body: "Hello", known: ["nora@whitfield.example"]) == .needsPress(.newPerson("new@person.example")), "one new person among them")
    }

    static func cards() {
        func draft(_ id: String, _ body: String) -> [String: Any] {
            ["type": "dynamic-tool", "toolName": "create_email_draft", "state": "output-available",
             "input": ["to": ["Nora Whitfield <nora@whitfield.example>"], "subject": "Hi", "body": body],
             "output": ["success": true, "draft_id": id, "thread_id": "t1", "subject": "Hi", "is_reply": false]]
        }
        let pieces = ChatPieces.from([["type": "text", "text": "Here."], draft("d1", "one"), ["type": "text", "text": "Warmer."], draft("d2", "two")])
        check(pieces.count == 3, "a rewrite takes the place of the draft before it")
        if case .card(.email(let card)) = pieces.last {
            check(card.draftID == "d2" && card.toName == "Nora Whitfield" && card.recipients.first?.address == "nora@whitfield.example", "the last draft, with its person")
        } else { check(false, "the last piece is the draft") }
        check(ChatPieces.from([["type": "dynamic-tool", "toolName": "create_email_draft", "state": "input-available", "input": [:]]]).isEmpty, "nothing before it is written")
        check(ChatPieces.from([["type": "dynamic-tool", "toolName": "create_email_draft", "state": "output-available", "input": [:], "output": ["success": false]]]).isEmpty, "nothing when it failed")
        let held: [String: Any] = ["approval_id": UUID().uuidString, "code": "APPROVAL_REQUIRED", "success": false, "message": "Held"]
        check(ChatPieces.from([["type": "dynamic-tool", "toolName": "create_calendar_event", "state": "output-available", "output": held]]).count == 1, "a held call")
        check(ChatPieces.from([["type": "dynamic-tool", "toolName": "mcp__other__pay", "state": "output-available", "output": held]]).isEmpty, "never a connected app’s own words")
        let list = ChatPieces.from([["type": "tool-show", "state": "output-available", "output": ["success": true, "card": ["kind": "list", "title": "Due"], "count": 12, "items": [["id": "a", "title": "Ribbon"]]]]])
        if case .card(.list(let card)) = list.first { check(card.count == 12 && card.rows.first?.title == "Ribbon", "a list") } else { check(false, "a saved list card") }
        changes(draft)
        records(draft)
    }

    static func cardWords() {
        let plan = CardWords.opening("June 12, a barn. **No lilies.**\n\n## What we’re making\n\n- [ ] An arch, [white roses](https://x.example)\n- 14 tables\n- 5 bouquets")
        check(plan.map(\.text) == ["June 12, a barn. No lilies.", "What we’re making", "An arch, white roses", "14 tables"], "the first lines, without their marks: \(plan)")
        check(plan.map(\.isHeading) == [false, true, false, false], "which are headings")
        check(CardWords.opening("| a | b |\n---\n```\ncode\n```\nWords") == [.init(text: "Words")], "no tables, lines or code")
        check(CardWords.opening("One\n\n## Next").map(\.text) == ["One"], "no heading at the end")
        check(CardWords.opening("snake_case stays").first?.text == "snake_case stays", "an underscore in a word is a letter")
        check(CardWords.cameOfIt(4, done: 2) == "4 things, 2 are done" && CardWords.cameOfIt(3, done: 1) == "3 things, 1 is done" && CardWords.cameOfIt(2, done: 2) == "2 things, all done" && CardWords.cameOfIt(0, done: 0) == nil, "what came of it")
        check(CardWords.inside(notes: 2, files: 1) == "2 notes and 1 file" && CardWords.inside(notes: 0, files: 2) == "2 files" && CardWords.inside(notes: 0, files: 0) == nil, "what is in it")
        check(CardWords.names(["A", "B", "C", "D"]) == "A, B and 2 more", "many names")
        let stages = ["New", "Asked", "Quote", "Yes", "Won"]
        check(CardWords.steps(stages, at: "Quote").map(\.name) == ["Asked", "Quote", "Yes", "Won"] && CardWords.steps(stages, at: "Quote").map(\.reached) == [true, true, false, false], "the stages around it")
        check(CardWords.steps(stages, at: "New").map(\.name) == ["New", "Asked", "Quote", "Yes"] && CardWords.steps(stages, at: "Won").last?.now == true && CardWords.steps(stages, at: "Lost").isEmpty, "at the ends, and off the board")
        let now = Date()
        check(CardWords.waited(since: now.addingTimeInterval(-60), now: now) == "1 minute" && CardWords.waited(since: now.addingTimeInterval(-12 * 3600), now: now) == "12 hours" && CardWords.waited(since: now.addingTimeInterval(-72 * 3600), now: now) == "3 days", "how long")
        check(CardWords.tile("10 AM") == ("10", "AM") && CardWords.tile("14:30") == ("14:30", nil) && CardWords.tile(place: "27th") == ("27", "th"), "tiles")
    }

    static func records(_ draft: (String, String) -> [String: Any]) {
        func show(_ card: [String: Any], _ items: [[String: Any]], count: Int? = nil) -> [String: Any] {
            ["type": "tool-show", "state": "output-available", "output": ["success": true, "card": card, "count": count ?? items.count, "items": items] as [String: Any]]
        }
        func one(_ type: String, _ id: String, _ title: String) -> [String: Any] {
            ["type": "tool-show", "state": "output-available", "output": ["success": true, "card": ["kind": "record", "title": title, "record": ["type": type, "id": id]], "item": ["id": id, "title": title]] as [String: Any]]
        }
        func look(_ tool: String, _ input: [String: Any], _ output: [String: Any] = [:]) -> [String: Any] {
            ["type": "tool-" + tool, "state": "output-available", "input": input, "output": ["success": true].merging(output) { $1 }]
        }
        func record(_ parts: [[String: Any]], whole: Bool = true) -> RecordCard? {
            ChatPieces.from(parts, whole: whole).compactMap { if case .card(.record(let card)) = $0 { card } else { nil } }.first
        }
        func list(_ parts: [[String: Any]]) -> ListCard? { ChatPieces.from(parts).compactMap { if case .card(.list(let card)) = $0 { card } else { nil } }.first }

        for (type, kind) in [("contact", RecordKind.person), ("company", .company), ("action", .todo), ("capture", .recording), ("project", .project), ("document", .document)] {
            check(record([one(type, "a", "One")]) == RecordCard(kind: kind, id: "a", title: "One"), "a \(type) gets its own card")
        }
        check(list([one("initiative", "a", "Grow")])?.rows.first?.kind == nil, "a kind with no card stays a plain line")
        check(record([show(["kind": "pipelines", "title": "Deals", "target": ["type": "data_row", "id": "d", "label": "June"]], [["id": "d", "title": "June"]])])?.kind == .deal, "a deal opened on its board")
        check(record([show(["kind": "spreadsheets", "title": "Sheets", "target": ["type": "spreadsheet", "id": "s", "label": "Prices"]], [["id": "s:0", "title": "Tab 1"], ["id": "s:1", "title": "Tab 2"]])]) == RecordCard(kind: .spreadsheet, id: "s", title: "Prices"), "a spreadsheet, not its tabs")
        check(record([show(["kind": "sequences", "title": "Out", "target": ["type": "sequence", "id": "q", "label": "Restaurants"]], [["id": "1", "title": "Step 1"]])])?.id == "q", "outreach, not its first email")
        check(list([show(["kind": "pipelines", "title": "Deals"], [["id": "p", "name": "Sales"], ["id": "r", "name": "Repairs"]])])?.kind == nil, "pipelines aren’t deals")
        let meeting = record([show(["kind": "calendar", "title": "Today"], [["id": "e", "title": "Amara", "start": "2026-01-05T10:00:00Z", "end": "2026-01-05T11:00:00Z"]])])
        check(meeting?.kind == .meeting && meeting?.start == "2026-01-05T10:00:00Z", "one meeting, with the day to look on")
        check(record([show(["kind": "list", "entity_type": "action", "title": "Due"], [["id": "a", "title": "Ribbon"]])])?.kind == .todo, "a list of one is that one")
        let many = list([show(["kind": "list", "entity_type": "action", "title": "Due"], [["id": "a", "title": "Ribbon"], ["id": "b", "title": "Van"]], count: 12)])
        check(many?.kind == .todo && many?.count == 12 && many?.isMixed == false, "a list of to-dos")
        check(record([show(["kind": "list", "entity_type": "action", "title": "Due"], [["id": "a", "title": "Ribbon"]], count: 3)]) == nil, "the first of three isn’t the only one")
        check(list([show(["kind": "mail", "title": "Inbox"], [["thread_id": "t", "subject": "Invoice"]])])?.rows.first?.id == "t", "an email opens by its conversation")

        let mixed = list([one("company", "c", "Harbor & Pine"), one("contact", "p", "Hannah Cole"), one("company", "c", "Harbor & Pine")])
        check(mixed?.rows.count == 2 && mixed?.isMixed == true && mixed?.kind == nil, "different kinds share one card, nothing twice")
        check(ChatPieces.from([one("company", "c", "A"), ["type": "text", "text": "And"], one("contact", "p", "B")]).count == 3, "apart when the agent spoke between them")

        check(record([look("get_deal", ["deal_id": "D1"])]) == RecordCard(kind: .deal, id: "d1", title: ""), "a deal it looked up")
        check(record([look("get_deal", ["deal_id": "d1"])], whole: false) == nil, "not while the answer is still coming")
        check(record([look("get_deal", ["deal_id": "d1"]), look("get_deal", ["deal_id": "d1"])])?.id == "d1", "looked up twice is still one")
        check(ChatPieces.from([look("get_deal", ["deal_id": "d1"]), look("get_deal", ["deal_id": "d2"])]).isEmpty, "several were only looked at")
        check(ChatPieces.from([look("get_deal", ["deal_id": "d1"]), draft("m1", "Hi")]).count == 1, "nor on the way to an email")
        check(ChatPieces.from([["type": "tool-get_deal", "state": "output-available", "input": ["deal_id": "d1"], "output": ["success": false]]]).isEmpty, "nothing when it wasn’t found")
        check(record([look("get_rank_history", ["tracker_id": "t", "keyword_id": "k"])])?.parent == "t", "a search, with its tracker")
        check(record([look("get_rank_history", ["tracker_id": "t"])]) == nil, "the totals aren’t one search")
        check(record([look("list_attachments", [:], ["attachments": [["id": "f", "file_name": "Lease.pdf"]]])])?.title == "Lease.pdf", "the only file")
        check(record([look("list_attachments", [:], ["attachments": [["id": "f"], ["id": "g"]]])]) == nil, "not the first of two")
        check(record([look("list_bot_work", [:], ["bot": ["bot_id": "00000000-0000-4000-8000-0000000000a1", "name": "Website"]])])?.kind == .agent, "one agent")
        check(record([look("list_bot_work", [:], ["bots": [["bot_id": "b"]]])]) == nil, "not the list of all of them")
        check(record([look("change_website", [:], ["change_id": "c"])]) == RecordCard(kind: .change, id: "c", title: ""), "a change to the website")
        check(record([look("change_website", ["page": "1"], ["text": "Hours"])]) == nil, "a page that was only read isn’t a change")
        check(CardTalk.hints(for: many!) == ["Open Ribbon", "Start with Van"], "what can be said under several")
        check(CardTalk.hints(for: ListCard(title: "", rows: [.init(id: "1", title: "Ruth Castellan", kind: .person), .init(id: "2", title: "Victor Hale", kind: .person)], count: 2)) == ["Open Ruth’s", "Start with Victor"], "people by their first names")
        check(CardTalk.hints(for: ListCard(title: "", rows: [.init(id: "1", title: "Nora Whitfield", kind: .person), .init(id: "2", title: "Nora Bell", kind: .person)], count: 2)) == ["Open Nora Whitfield’s", "Start with Nora Bell"], "two with one first name, in full")
    }

    static func changes(_ draft: (String, String) -> [String: Any]) {
        func revise(_ old: String, _ now: String, row: String?, _ body: String) -> [String: Any] {
            ["type": "tool-revise_email_draft", "state": "output-available", "input": ["draft_id": old, "body": body],
             "output": ["success": true, "draft_row_id": row as Any? ?? NSNull(), "draft_id": now, "mailbox_updated": true, "subject": "Hi", "to": ["nora@whitfield.example"], "cc": [String]()] as [String: Any]]
        }
        func look(_ ids: [String]) -> [String: Any] {
            ["type": "tool-get_email_drafts", "state": "output-available", "input": [String: Any](),
             "output": ["success": true, "count": ids.count, "drafts": ids.map { ["id": $0, "status": "pending_review", "provider_draft_id": "m-" + $0, "body_text": "old " + $0] }] as [String: Any]]
        }
        func emails(_ pieces: [ChatPiece]) -> [EmailDraftCard] { pieces.compactMap { if case .card(.email(let card)) = $0 { card } else { nil } } }
        func refs(_ pieces: [ChatPiece]) -> [String] { pieces.flatMap { if case .card(.drafts(let refs)) = $0 { refs.map(\.id) } else { [String]() } } }

        let talk = ChatPieces.settled([ChatPieces.from([draft("d1", "one")]), ChatPieces.from([revise("d1", "d1b", row: "r1", "two")]), ChatPieces.from([revise("d1b", "d1c", row: "r1", "three")])])
        check(emails(talk[0]).isEmpty && emails(talk[1]).isEmpty, "the old versions are gone, so they can’t be sent")
        let last = emails(talk[2]).first
        check(last?.draftID == "d1c" && last?.threadID == "t1" && last?.rowID == "r1" && last?.toName == "Nora Whitfield", "a change keeps the conversation and the name")
        check(last?.was?.body == "two", "and the words just before it")
        check(ChatPieces.settled(talk) == talk, "settling twice changes nothing")
        let same = ChatPieces.settled([ChatPieces.from([draft("d1", "one")]), ChatPieces.from([revise("d1", "d1", row: "r1", "two")])])
        check(emails(same[0]).isEmpty && emails(same[1]).first?.body == "two", "a mailbox that keeps the id")
        let found = ChatPieces.from([look(["r1", "r2"]), revise("r1", "m9", row: "r1", "new")])
        check(refs(found).isEmpty && emails(found).first?.was?.body == "old r1", "looked up only to change it")
        let later = ChatPieces.settled([ChatPieces.from([look(["r1", "r2"])]), ChatPieces.from([revise("m-r1", "m9", row: "r1", "new")])])
        check(refs(later[0]) == ["r2"] && emails(later[1]).count == 1, "the others stay where they were")
        check(refs(ChatPieces.from([["type": "tool-get_email_drafts", "state": "output-available", "output": ["scrubbed": "mail", "success": true, "count": 1, "draft_ids": ["r1"]] as [String: Any]]])) == ["r1"], "a saved chat keeps the ids")
        check(ChatPieces.from([look([])]).isEmpty, "no drafts, no card")
        check(refs(ChatPieces.from([look(["r1", "r2"]), ["type": "tool-discard_email_draft", "state": "output-available", "input": ["draft_ids": ["draft:r1"]], "output": ["success": true]]])) == ["r2"], "one put away")
        var other = draft("d2", "two")
        other["input"] = ["to": ["theo@fernhill.example"], "subject": "Hi", "body": "two"] as [String: Any]
        check(emails(ChatPieces.from([draft("d1", "one"), other])).count == 2, "two people, two emails")

        func marked(_ old: String, _ new: String) -> [String] { ChangedWords.runs(from: old, to: new).filter(\.new).map(\.text) }
        check(marked("Hi Nora,\n\nHere’s the quote.", "Hi Nora,\n\nI loved the barn. Here’s the quote.") == ["I loved the barn."], "a new sentence")
        check(marked("See you Friday then", "See you then").isEmpty, "words taken out leave no mark")
        let text = " One\n\ntwo  three\n"
        check(ChangedWords.runs(from: "", to: text).map(\.text).joined() == text, "nothing is lost")
        check(ChangedWords.runs(from: text, to: text) == [.init(text: text, new: false)], "nothing changed")

        func to(_ who: String, _ subject: String) -> EmailDraftCard { EmailDraftCard(draftID: who, threadID: "", subject: subject, to: [who], cc: [], bcc: [], body: "", isReply: false) }
        let two = [to("hannah@harborandpine.example", "Re: Invoice 1042"), to("Nora Whitfield <nora@whitfield.example>", "Your wedding flowers, June 12")]
        check(DraftsNamed.order(two, by: "Nora’s quote is first, then Hannah.") == ([1, 0], 2), "in the order they are said")
        check(DraftsNamed.order(two, by: "Invoice 1042 is written.") == ([0, 1], 1), "by what it is about")
        check(DraftsNamed.order([to("ann@a.example", "Hi")], by: "I planned it").named == 0, "never part of a word")
        check(SendByVoice.decide(recipients: two[0].recipients, subject: "Hello", body: "Here it is", files: ["Invoice 1042.pdf"], known: ["hannah@harborandpine.example"]) == .needsPress(.bill), "a bill that is only attached")
    }
}
