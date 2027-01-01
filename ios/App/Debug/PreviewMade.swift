#if DEBUG
import Foundation

/// What was made for the flower shop, and what came in, in the shapes the server sends.
extension PreviewServer {
    static let madePages: [String: [AppRoute]] = ["PhMade": [], "PhMadeDocs": [], "PhMadePages": [], "PhMadeNone": [], "PhIncoming": [.todo(.incoming)], "PhIncMsg": [.todo(.incoming)],
                                                  "PhIncAt": [.todo(.incoming)], "PhIncMail": [.todo(.incoming)]]

    static let valentine = #"{"id":"valentine","title":"Valentine’s week, day by day","content_preview":" ## Monday\n\nTulips and roses land at 6 AM. Lena strips and buckets them.\n\n## Tuesday\n\nThe 40 small bouquets for Harbor Road, and the ribbon.\n\n## Wednesday\n\nPhone orders close at noon.","created_by_name":"Joseph","created_at":"\#(at(9, day: -1))","updated_at":"\#(at(9, day: -1))"},"#

    static var made: [Answer] {
        guard let page = value("-previewPage"), page.hasPrefix("PhMade") || page == "PhVarAgent" else { return [] }
        if page == "PhMadeNone" {
            return [Answer("GET", "/api/account/documents*", #"{"documents":[]}"#), Answer("GET", "/api/account/spreadsheets*", #"{"spreadsheets":[]}"#),
                    Answer("GET", "/api/account/feed*", #"{"entries":[]}"#), Answer("GET", "/api/account/website/keep*", #"{"site":null,"changed":[]}"#)]
        }
        func entry(_ id: String, _ at: String, _ kind: String, _ name: String) -> String {
            #"{"type":"document","id":"\#(id)","label":"","last":{"action":"updated","at":"\#(at)","actor":{"kind":"\#(kind)","name":"\#(name)","me":false}},"count":1}"#
        }
        let agent = [entry("plan", at(11, day: -1), "agent", "Joseph"), entry("valentine", at(9, day: -1), "agent", "Joseph")]
        return [
            Answer("GET", "/api/account/feed*", #"{"entries":[\#((agent + [entry("open", at(9, day: -2), "member", "Lena Ortiz")]).joined(separator: ","))]}"#),
            Answer("GET", "/api/account/feed?actor=agent*", #"{"entries":[\#(agent.joined(separator: ","))]}"#),
            Answer("GET", "/api/account/website/keep*", #"{"site":{"url":"https://fernhillflowers.example","host":"fernhillflowers.example"},"canChange":true,"forms":[],"changed":[{"id":"p1","at":"\#(at(9, day: -21))","title":"Front page","undo":false},{"id":"p2","at":"\#(at(9, day: -64))","title":"Our shops","undo":false}]}"#),
        ]
    }

    static var incoming: [Answer] {
        let page = value("-previewPage") ?? ""
        guard page.hasPrefix("PhInc") || ["PhTeam", "PhVarTeam", "PhNewChan"].contains(page) || page == "PhVarAgent" || page == "PhTodo" || page == "PhTodoFour" else { return [Answer("GET", "/api/account/inbox", #"{"items":[],"held":[],"mail":[]}"#)] }
        func chat(_ id: Int, _ who: String, _ words: String, _ at: String, place: String?, reason: String) -> String {
            let place = place.map { #""\#($0)""# } ?? "null"
            return #"{"key":"n:c\#(id)","source":"notification","category":"messages","at":"\#(at)","title":"\#(who)","body":"\#(words)","unread":true,"count":1,"notificationIds":["\#(made(300 + id))"],"actor":{"id":"m\#(id)","name":"\#(who)","avatarUrl":null},"open":{"kind":"team_chat","channelId":"c\#(id)","messageId":"msg\#(id)","threadRootId":null},"type":"team_chat_message","row":{"id":"\#(made(300 + id))","target_type":"team_chat_message","target_id":"msg\#(id)","metadata":{"channel_kind":"\#(place == "null" ? "dm" : "channel")","reason":"\#(reason)","author_name":"\#(who)","place":\#(place)}}}"#
        }
        let items = [
            chat(1, "Theo Park", "Do you want the big van?", at(8, 16), place: nil, reason: "dm"),
            chat(2, "Theo Park", "I can take Larkspur at 7", at(8, 15), place: "#deliveries", reason: "all"),
            chat(3, "Lena Ortiz", "@Alex the ribbon came in short", at(12, day: -2), place: "#elm-street", reason: "mention"),
            #"{"key":"mail:i4","source":"mail","category":"mail","at":"\#(at(9, day: -2))","title":"Tidewater Growers","body":null,"unread":true,"count":1,"notificationIds":[],"messages":1,"actor":null,"open":{"kind":"mail","threadIndexId":"i4","providerThreadId":"t6","accountId":"m1"},"type":"mail_to_respond","why":"respond"}"#,
        ]
        return [Answer("GET", "/api/account/inbox", #"{"items":[\#(items.joined(separator: ","))],"held":[],"mail":[]}"#),
                Answer("POST", "/api/account/email/threads/headers", #"{"headers":{"i4":{"subject":"June peonies, $3.10 a stem","snippet":"","from_name":"Tidewater Growers"}}}"#),
                // Written by itself, with no card about it.
                Answer("GET", "/api/account/email/drafts*", #"{"drafts":[{"id":"d4","subject":"Re: Invoice 1042","to_emails":["Harbor & Pine <hannah@harborandpine.example>"],"status":"pending_review","created_at":"\#(at(5))","provider_draft_id":"md4","provider_thread_id":"t4","is_reply":true}]}"#)]
    }
}
#endif
