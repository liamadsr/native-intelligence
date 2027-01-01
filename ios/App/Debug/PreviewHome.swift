#if DEBUG
import Foundation

extension PreviewServer {
    static let homePages: [String: [AppRoute]] = ["PhMenu": [.menu], "PhMenuNew": [.menu], "PhChats": [.menu, .chats], "PhChatsNone": [.menu, .chats], "PhChatNew": [.menu, .chats, .newChat], "PhSpaces": [.menu], "PhAsked": [.mail(.list)], "PhSearch": [.menu, .search], "PhSearchNone": [.menu, .search], "PhSpacesRec": [.menu], "PhChatPlan": [.earlierChat(id: UUID(), title: "Valentine’s week, day by day")],
                                                  "PhChatAsk": [.earlierChat(id: UUID(), title: "The spring page")], "PhChatLoading": [.earlierChat(id: UUID(), title: "Valentine’s Day ordering")],
                                                  "PhAnswerBig": [.answer(LongAnswer(plan, asked: "Valentine’s week, day by day")!, at: .now.addingTimeInterval(-86_400))]]

    static let plan = """
    Here it is, day by day. Saturday is the one to watch.

    ### Wednesday the 10th
    Tulips and roses land at 6 AM. Lena strips and buckets them, about four hours.

    ### Thursday the 11th
    Make the 40 small bouquets for Harbor Road. Theo drops them at 4.

    ### Friday the 12th
    Phone orders close at noon. You make the 22 large ones.

    ### Saturday the 13th
    The busiest day. You ran out at 4 PM last year, so hold 14 dozen back until 2.

    ### Sunday the 14th
    Deliveries from 7 AM, two vans, 38 stops.
    """

    static let quote = "Hi Nora,\n\nHere’s the quote for June 12: $4,800 for the arch, 14 tables and the bouquets, with delivery. A $1,200 deposit holds the date.\n\nAlex"
    static let warmer = quote.replacingOccurrences(of: "Here’s the", with: "I loved the barn, and I keep thinking about flowers along that back wall. Here’s the")

    static var home: [Answer] {
        let space = workspace.uuidString.lowercased()
        return [
            Answer("GET", "/api/account/attention-items", """
            {"items":[],"asks":[
            {"id":"quote","workspace_id":"\(space)","kind":"draft_email","title":"Nora Whitfield’s wedding quote","why":"Written, $4,800. It needs your yes.","payload":{"email_to_name":"Nora Whitfield","draft_id":"d1"},"created_at":"\(at(8, 3))"},
            {"id":"marcus","workspace_id":"\(space)","kind":"question","title":"Marcus wants Thursday at 7 AM","why":"Lena starts at 7:30. Theo could take it.","payload":{},"created_at":"\(at(7, 41))"},
            {"id":"victor","workspace_id":"\(space)","kind":"question","title":"Victor Hale called last night","why":"12 tables for Friday. You stop at 8.","payload":{},"created_at":"\(at(6, 0))"}]}
            """),
            Answer("GET", "/api/account/agent-work?light=1", """
            {"light":true,"items":[{"id":"w1","workspace_id":"\(space)","kind":"work","status":"running","title":"Compare peony prices for June","current_step":"2 of 3 growers have answered","ai_team_member_id":"t0","created_at":"\(at(7))"}],
            "roster":[{"id":"t0","workspace_id":"\(space)","name":"Joseph","is_system":true}]}
            """),
            Answer("GET", "/api/account/workspace/list", #"{"workspaces":[{"id":"\#(space)","member_count":3}]}"#),
            Answer("GET", "/api/account/search\(value("-previewPage") == "PhSearchNone" ? "" : "/none")", #"{"results":{}}"#),
            Answer("GET", "/api/account/search\(value("-previewPage") == "PhSearchNone" ? "/none" : "")", """
            {"query":"peonies","results":{"action":[{"kind":"action","score":0.9,"id":"00000000-0000-4000-8000-0000000000a1","title":"Compare peony prices for June","status":"in progress"}],
            "email_thread":[{"kind":"email_thread","score":0.8,"id":"t9","title":"Tidewater Growers: June peonies"}],
            "capture":[{"kind":"capture","score":0.7,"capture":{"id":"00000000-0000-4000-8000-0000000000c1","title":"Nora, wedding flowers"}}],
            "spreadsheet":[{"kind":"spreadsheet","score":0.5,"id":"s1","title":"Spring price list"}]}}
            """),
            // The two emails that wait, and the conversations they are in.
            Answer("GET", "/api/account/email/drafts/d4", #"{"draft":{"id":"d4","subject":"Re: Invoice 1042","to_emails":["hannah@harborandpine.example"],"cc_emails":[],"status":"pending_review","provider_draft_id":"md4","provider_thread_id":"t4","is_reply":true,"body_text":"Hi Hannah, sorry about that. Invoice 1042 is attached, $1,850, due January 15."}}"#),
            Answer("GET", "/api/account/email/threads/t4", #"{"threadId":"t4","accountId":"m1","mailboxEmail":"alex@fernhillflowers.example","subject":"Invoice 1042","messages":[{"id":"m41","from":{"name":"Hannah Cole","email":"hannah@harborandpine.example"},"to":[{"name":"Alex Rivera","email":"alex@fernhillflowers.example"}],"date":"\#(at(16, 0, day: -1))","isDraft":false,"bodyText":"I don’t think we ever got invoice 1042. Can you send it to me?","attachments":[]},{"id":"md4","to":[{"name":null,"email":"hannah@harborandpine.example"}],"isDraft":true,"bodyText":"Hi Hannah","attachments":[{"name":"Invoice 1042.pdf","size":51200}]}]}"#),
            Answer("GET", "/api/account/email/threads/tq", #"{"threadId":"tq","accountId":"m1","mailboxEmail":"alex@fernhillflowers.example","subject":"Your wedding flowers, June 12","messages":[{"id":"d1","to":[{"name":"Nora Whitfield","email":"nora@whitfield.example"}],"isDraft":true,"bodyText":"Hi Nora","attachments":[]}]}"#),
            Answer("GET", "/api/account/email/threads/t20", #"{"threadId":"t20","accountId":"m1","mailboxEmail":"alex@fernhillflowers.example","subject":"400 tulips a week","messages":[{"id":"d2","to":[{"name":"Priya Shah","email":"priya@tidewater.example"}],"isDraft":true,"bodyText":"Hi Priya","attachments":[]}]}"#),
            Answer("GET", "/api/account/workspace/features", #"{"edition":"full","effectiveFeatures":"all"}"#),
            Answer("GET", "/api/calendar/events*", """
            {"events":[{"id":"e1","title":"Amara from The Alder Hotel","start":"\(at(23, 30))","end":"\(at(23, 59))","isAllDay":false}]}
            """),
        ]
    }
}

extension iOSEveChatViewModel {
    /// The conversation as it stands at each of the design's talk screens.
    func showPreview(_ page: String) {
        func email(_ body: String) -> ChatPiece {
            .card(.email(EmailDraftCard(draftID: "d1", threadID: "tq", subject: "Your wedding flowers, June 12", to: ["Nora Whitfield <nora@whitfield.example>"], cc: [], bcc: [],
                                        body: body, isReply: false)))
        }
        let warmer = ChatPiece.card(.email(EmailDraftCard(draftID: "md1b", threadID: "", subject: "Your wedding flowers, June 12", to: ["nora@whitfield.example"], cc: [], bcc: [],
                                                          body: PreviewServer.warmer, isReply: false, replaces: "d1")))
        let waiting = ChatPiece.card(.drafts([DraftRef(id: "d1"), DraftRef(id: "d4")]))
        var lines: [(AgentMessageRole, [ChatPiece])] = []
        if page == "PhChatReady" { lines = [(.user, [.text("What’s ready to send?")]), (.assistant, [.text("Two emails. Nora’s quote is first."), waiting])] }
        if page == "PhChatReply" { lines = [(.user, [.text("Show me the reply to Harbor & Pine")]), (.assistant, [.text("Hannah says invoice 1042 never came. This sends it again."), .card(.drafts([DraftRef(id: "d4")]))])] }
        if page == "PhChatRevised" { lines = [(.assistant, [email(PreviewServer.quote)]), (.user, [.text("Say I loved the barn")]), (.assistant, [.text("Added."), warmer])] }
        if page.hasPrefix("PhTalk") {
            lines.append((.user, [.text("What needs me this morning?")]))
            if page != "PhTalk" { lines.append((.assistant, [.text("Three things. Nora’s quote is written, so let’s start there.")])) }
            if page == "PhTalkShow" {
                lines = [(.user, [.text("Who’s this?")]), (.assistant, [.text("That’s Sofia’s card, from Olive & Reed. Should I save it?")])]
            }
            if ["PhTalkMail", "PhTalkWarm"].contains(page) {
                lines.append((.user, [.text("Read it to me.")]))
                lines.append((.assistant, [.text("It’s $4,800, the same as you told Nora yesterday. Anything to change?"),
                                           email(PreviewServer.quote)]))
            }
            if page == "PhTalkWarm" { lines += [(.user, [.text("Say I loved the barn.")]), (.assistant, [.text("Added. Send it to Nora?"), warmer])] }
            if page == "PhTalkHarbor" {
                lines += [(.user, [.text("What about Harbor & Pine?")]), (.assistant, [.text("Hannah never got invoice 1042. I wrote this, with the invoice in it."), waiting])]
            }
        }
        if ["PhConnect", "PhConnectType", "PhReading"].contains(page) {
            lines = [(.user, [.text("We sell flowers. Two shops, and a lot of weddings.")]),
                     (.assistant, [.text("Lovely. Where do your mail and calendar live? I’ll read them and tell you what’s waiting.")])]
        }
        if page == "PhAsked" { lines = [(.user, [.text("What’s new in my mail?")]), (.assistant, [.text("Nora, Marcus and Harbor & Pine need you. The rest is filed.")])] }
        if page == "PhAfter" { lines = [(.user, [.text("Send it.")]), (.assistant, [.text("I’ll tell you when Nora answers.")])] }
        if page == "PhTalkPress" {
            lines = [(.user, [.text("Send it.")]), (.assistant, [.text("You haven’t written to Victor before. Press Send and it goes."), .card(.email(EmailDraftCard(
                draftID: "d2", threadID: "", subject: "Tables for Friday", to: ["Victor Hale <victor@hale.example>"], cc: [], bcc: [],
                body: "Hi Victor, it’s Alex from Fernhill Flower Shop. For Friday we can do 8 tables. Would that work?", isReply: false)))])]
        }
        if page == "PhChatPlan" { lines = [(.user, [.text("Plan Valentine’s week for me")]), (.assistant, [.text(PreviewServer.plan)])] }
        if page == "PhChatFail" { lines = [(.user, [.text("What did we sell on Saturday?")])] }
        if page == "PhChatAsk" { lines = [(.user, [.text("Put the spring flowers on the website")])] }
        if ["PhBrowSmall", "PhBrowAway"].contains(page) { lines = [(.user, [.text("What does Hollis Farm charge for 400 stems?")]), (.assistant, [.text("I’m on their website now. You can watch.")])] }
        if page.hasPrefix("PhCard") { lines = PreviewServer.cardLines(page) }
        if page.hasPrefix("PhAct") {
            lines = [(.user, [.text("What did we sell on Saturday?")]), (.assistant, [.text("$1,140 at Elm Street and $690 at Harbor Road. The tulips went first.")]),
                     (.assistant, [.text("Peonies cost $4.10 a stem this week, up 60 cents. Should I ask Hollis Farm for a price?")])]
            if ["PhActSent", "PhActMine", "PhActJump", "PhActFail"].contains(page) { lines.append((.user, [.text("How many tulips do we have left?")])) }
            if page == "PhActJump" { lines.append((.assistant, [.text("Two buckets at Elm Street, about 140 stems. Harbor Road is out.")])) }
        }
        setPreview(lines)
        setPreview(state: page)
        if page.hasPrefix("PhAct") {
            if page == "PhActOff" { Signal.shared.setPreview(online: false) }
            setPreview(acts: page)
            if page == "PhActBack" {
                AskDrafts.shared.returned = .init(words: "How many tulips do we have left?", chat: ObjectIdentifier(self))
                Toasts.shared.show("Taken back. \(agentName) stopped.")
            }
            if page == "PhActFail" { Toasts.shared.show("Your reaction didn’t save. Try again in a moment.") }
        }
        if page == "PhAfter", let last = messages.last {
            AgentCall.shared.setPreview(past: PastTalk(id: UUID(), conversation: nil, after: last.id, startedAt: .now.addingTimeInterval(-240), endedAt: .now, done: ["Quote sent to Nora"]))
        }
    }
}

extension ChatHold {
    /// The sheets of the held message, and the ring a quote leads to.
    func showPreview(_ chat: iOSEveChatViewModel) async {
        guard PreviewServer.on, let page = PreviewServer.value("-previewPage"), page.hasPrefix("PhAct") else { return }
        try? await Task.sleep(for: .milliseconds(900))
        let answers = chat.messages.filter { $0.role == .assistant }
        guard let sales = answers.first, let bubble = chat.drawn(sales).first?.first else { return }
        switch page {
        case "PhActHold": held = Held(message: sales, bubble: bubble)
        case "PhActPart": held = Held(message: sales, bubble: bubble, step: .part)
        case "PhActWrong": held = Held(message: answers[1], bubble: chat.drawn(answers[1]).first?.first, step: .wrong)
        case "PhActMine": if let mine = chat.messages.last(where: { $0.role == .user }) { held = Held(message: mine, bubble: nil) }
        case "PhActJump": if let reply = chat.quotes.values.first { jump(to: reply, in: chat) }
        default: break
        }
    }
}

extension AgentCall {
    func showPreview(_ page: String) {
        guard page.hasPrefix("PhTalk") || page.hasPrefix("PhCardTalk") || page == "PhTodoTalk" || ["PhNoMic", "PhConnect", "PhReading"].contains(page) else { return }
        setPreview(phase: ["PhTalkMail", "PhConnect"].contains(page) ? .speaking : .listening, muted: page == "PhTalkMuted",
                   deaf: page == "PhNoMic" ? "I can’t hear you. The microphone is off for Native Intelligence. Turn it on in your iPhone’s settings, or type." : nil,
                   hearing: page == "PhTodoTalk" ? "And tell Marcus that Theo can take it at seven" : "")
    }
}
#endif
