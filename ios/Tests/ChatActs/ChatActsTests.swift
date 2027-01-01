import Foundation

@main struct ChatActsTests {
    nonisolated(unsafe) static var failed = 0
    static func expect(_ value: Bool, _ what: String) { if !value { failed += 1; print("FAILED: \(what)") } }

    static func main() throws {
        try bubbles()
        replies()
        reactions()
        takeBack()
        if failed > 0 { print("\(failed) failed"); exit(1) }
        print("Chat reactions, replies and undo: all passed")
    }

    /// The same bubbles as the website, answer by answer.
    static func bubbles() throws {
        struct Golden: Decodable { let rule: Int; let cases: [Case]; struct Case: Decodable { let text: String; let bubbles: [String] } }
        let golden = try JSONDecoder().decode(Golden.self, from: Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1])))
        expect(golden.rule == MessageReaction.rule, "The website counts bubbles by another rule now")
        for (i, one) in golden.cases.enumerated() where ReplySplit.bubbles(one.text) != one.bubbles {
            expect(false, "Answer \(i): \(one.bubbles.map { String($0.prefix(60)) }) on the website, \(ReplySplit.bubbles(one.text).map { String($0.prefix(60)) }) here")
        }
        print("\(golden.cases.count) answers compared with the website")

        let short = AnswerBubble.of(["It sold out.", "Should I order more?"], asked: nil)
        expect(short.map { $0.map(\.place) } == [[0], [1]], "Two pieces of words are two places")
        let list = (1...30).map { "- Line \($0) of the plan" }.joined(separator: "\n")
        let long = AnswerBubble.of(["Here it is.\n\n\(list)\n\nShould I book the van?", "Done."], asked: "Plan it")
        expect(long[0].count == 2 && long[0][0].places == [0] && long[0][1].places == [1], "The first line is its own; the question is in the long part")
        expect(long[1][0].places == [2], "What comes after a long answer counts on from it")
        expect(AnswerBubble.of(["<!-- card:4 -->", "Hi"], asked: nil).map(\.count) == [0, 1], "A mark alone draws nothing")
    }

    static func replies() {
        let reply = MessageReply(messageId: "msg_1", quote: "  The  tulips\n\n\n\nwent “first”. ", part: false)!
        expect(reply.quote == "The tulips\n\nwent “first”.", "Spaces and empty lines are tidied")
        expect(reply.note == "[Replying to your earlier message: \"The tulips\\n\\nwent “first”.\"]", "The agent’s line: \(reply.note)")
        expect(MessageReply(messageId: "a", quote: "x\"]/y", part: true)!.note == "[Replying to this part of your earlier message: \"x\\\"]/y\"]", "A quotation mark can’t end the line")
        expect(MessageReply(reply.json) == reply, "What is saved reads back")
        expect(reply.json["selected"] == nil, "Selected is left out unless the person picked the words")
        expect(MessageReply(MessageReply(messageId: "a", quote: "x", part: true, selected: true)!.json)?.selected == true, "Picked words stay picked")
        expect(MessageReply(messageId: "a b", quote: "x", part: false) == nil && MessageReply(messageId: "a", quote: " \n", part: false) == nil, "No such message, or no words: no reply")
        expect(MessageReply(["messageId": "a", "role": "system", "quote": "x"]) == nil, "Only the two of them speak")
        expect(MessageReply(messageId: "a", quote: String(repeating: "word ", count: 400), part: false)!.quote.count <= 600, "A long quote is cut")
        expect(MessageReply.plain("**Two** buckets, see [the list](https://x.example).\n\n- about 140 stems") == "Two buckets, see the list. about 140 stems", "A quote has no markdown")
        expect(MessageReply.plain("```\ncode\n```").contains("code"), "Only code: its own words")
        expect(MessageReply.sentences("$1,140 at Elm Street and $690 at Harbor Road. The tulips went first.") == ["$1,140 at Elm Street and $690 at Harbor Road.", "The tulips went first."], "Sentences to pick from")
    }

    static func reactions() {
        let asked = "Peonies cost $4.10 a stem. Should I ask Hollis Farm for a price?"
        expect(MessageReaction.asks(asked) && MessageReaction.asks("Want it? 🙂") && MessageReaction.asks("**Shall I?**\n"), "It asks")
        expect(!MessageReaction.asks("Should I? I did.") && !MessageReaction.asks(""), "It doesn’t ask")
        for (emoji, newest, asks, goes) in [("👍", true, true, true), ("👍🏽", true, true, true), ("👎", true, true, true), ("👍", false, true, false), ("👍", true, false, false), ("❤️", true, true, false), ("👀", true, true, false), ("🤔", false, false, true), ("❓", true, false, true)] {
            expect(MessageReaction.answers(emoji, newest: newest, asked: asks) == goes, "\(emoji) newest \(newest) asked \(asks)")
        }
        expect(MessageReaction.all.allSatisfy { $0.count == 1 } && Set(MessageReaction.all).count == MessageReaction.all.count, "Each is one emoji, once")
        expect(MessageReaction.words("👍", excerpt: "Should I?", asked: true) == "[Reaction, no words: I reacted 👍 (yes, go ahead) to your message, which asked me something: \"Should I?\"]", "The website’s words for a yes")
        let read = MessageReaction.read(["reactions": ["0": ["emoji": "❤️", "at": "2027-01-05T08:14:00.123Z", "rule": 2], "1": ["emoji": "no", "at": "2027-01-05T08:14:00Z"], "x": ["emoji": "👍", "at": "2027-01-05T08:14:00Z"], "2": ["emoji": "👍", "at": "2027-01-05T08:15:00Z"]]])
        expect(Set(read.keys) == [0, 2] && read[0]?.emoji == "❤️", "Saved reactions are checked")
        let at = Date(timeIntervalSince1970: 1_800_000_000)
        let thread: [(bubbles: [String], reactions: [Int: MessageReaction])] = [(["Old."], [0: .init(emoji: "👍", at: at)]), (["New.", asked], [1: .init(emoji: "👀", at: at + 20), 0: .init(emoji: "❤️", at: at + 30), 7: .init(emoji: "🎉", at: at + 40)])]
        let notes = MessageReaction.notes(thread, since: at + 5)
        expect(notes.map(\.emoji) == ["👀", "❤️"] && notes[0].asked && !notes[1].asked, "Only the new ones, oldest first")
        expect(MessageReaction.notes(Array(repeating: (["A."], [0: MessageReaction(emoji: "👍", at: at)]), count: 12), since: nil).count == 8, "Eight at most")
        expect(MessageReaction.date(MessageReaction.stamp(at)) == at, "A time reads back")
    }

    static func takeBack() {
        expect(TakeBack.isOpen(words: nil, tools: []) && TakeBack.isOpen(words: " \n", tools: ["get_deal", "ni_search_claims", "web_search", "read_email"]), "Looking things up: it can still be taken back")
        expect(!TakeBack.isOpen(words: "Two", tools: []), "It has begun to answer")
        for tool in ["create_email_draft", "ni_create_action", "update_deal", "send_quote", "getaway", "run_browser_task", "ask_user"] { expect(!TakeBack.isOpen(words: nil, tools: [tool]), "\(tool) may change something") }
    }
}
