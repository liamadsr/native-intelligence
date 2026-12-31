#if DEBUG
import Foundation

extension PreviewServer {
    static let homePages: [String: [AppRoute]] = ["PhMenu": [.menu], "PhSpaces": [.menu], "PhAsked": [.mail(.list)], "PhSearch": [.menu, .search]]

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
            Answer("GET", "/api/account/search", """
            {"query":"peonies","results":{"action":[{"kind":"action","score":0.9,"id":"00000000-0000-4000-8000-0000000000a1","title":"Compare peony prices for June","status":"in progress"}],
            "email_thread":[{"kind":"email_thread","score":0.8,"id":"t9","title":"Tidewater Growers: June peonies"}],
            "capture":[{"kind":"capture","score":0.7,"capture":{"id":"00000000-0000-4000-8000-0000000000c1","title":"Nora, wedding flowers"}}],
            "spreadsheet":[{"kind":"spreadsheet","score":0.5,"id":"s1","title":"Spring price list"}]}}
            """),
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
            .card(.email(EmailDraftCard(draftID: "d1", threadID: "t1", subject: "Your wedding flowers, June 12", to: ["Nora Whitfield <nora@whitfield.example>"], cc: [], bcc: [],
                                        body: body, isReply: false)))
        }
        var lines: [(AgentMessageRole, [ChatPiece])] = []
        if page.hasPrefix("PhTalk") {
            lines.append((.user, [.text("What needs me this morning?")]))
            if page != "PhTalk" { lines.append((.assistant, [.text("Three things. Nora’s quote is written, so let’s start there.")])) }
            if page == "PhTalkShow" {
                lines = [(.user, [.text("Who’s this?")]), (.assistant, [.text("That’s Sofia’s card, from Olive & Reed. Should I save it?")])]
            }
            if ["PhTalkMail", "PhTalkWarm"].contains(page) {
                lines.append((.user, [.text("Read it to me.")]))
                lines.append((.assistant, [.text("It’s $4,800, the same as you told Nora yesterday. Anything to change?"),
                                           email("Hi Nora,\n\nHere’s the quote for June 12: $4,800 for the arch, 14 tables and the bouquets, with delivery. A $1,200 deposit holds the date.\n\nAlex")]))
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
        setPreview(lines)
        if page == "PhAfter", let last = messages.last {
            AgentCall.shared.setPreview(past: PastTalk(id: UUID(), conversation: nil, after: last.id, startedAt: .now.addingTimeInterval(-240), endedAt: .now, done: ["Quote sent to Nora"]))
        }
    }
}

extension AgentCall {
    func showPreview(_ page: String) {
        guard page.hasPrefix("PhTalk") || page == "PhTodoTalk" || ["PhNoMic", "PhConnect", "PhReading"].contains(page) else { return }
        setPreview(phase: ["PhTalkMail", "PhConnect"].contains(page) ? .speaking : .listening, muted: page == "PhTalkMuted",
                   deaf: page == "PhNoMic" ? "I can’t hear you. The microphone is off for Native Intelligence. Turn it on in your iPhone’s settings, or type." : nil)
    }
}
#endif
