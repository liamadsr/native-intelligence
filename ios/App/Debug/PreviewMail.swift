#if DEBUG
import Foundation

extension PreviewServer {
    static let mailPages: [String: [AppRoute]] = [
        "PhMail": [.mail(.list)], "PhMailCust": [.mail(.list)], "PhMailTeam": [.mail(.list)], "PhMailRest": [.mail(.list)], "PhMailClear": [.mail(.list)],
        "PhMailOpen": [.mail(.list), .mail(.thread(id: "t1", account: "m1"))], "PhLater": [.mail(.list), .mail(.thread(id: "t1", account: "m1"))],
        "PhCompose": [.mail(.list), .mail(.compose(to: nil, name: nil))], "PhComposed": [.mail(.list), .mail(.compose(to: nil, name: nil))],
        // Not in the design file: a longer thread with a laid-out message, a file and no reply yet, and mail that comes back later.
        "MailLong": [.mail(.list), .mail(.thread(id: "t6", account: "m1"))], "MailLater": [.mail(.list), .mail(.later)],
        // Where the new Mail is off: the plain inbox.
        // What the tidy archived, as "See what it filed" opens it.
        "MailFiled": [.mail(.list)],
        "MailPlain": [.mail(.list)],
    ]

    private static func thread(_ id: String, _ from: String, _ ask: String, _ at: String, lane: String, home: String? = nil, new: Bool = false, held: Bool = false, group: String = "mail", extra: String = "") -> String {
        """
        {"id":"\(id)","provider_thread_id":"\(id)","account_id":"m1","folder":"inbox","from_email":"\(id)@fernhill.example","from_name":"\(from)","is_unread":\(new),"last_message_at":"\(at)",
        "lane":"\(lane)",\(home.map { "\"home\":\"\($0)\"," } ?? "")"group":\(lane == "other" ? "\"\(group)\"" : "null"),"ask":"\(ask)"\(held ? ",\"held\":true,\"held_subject\":\"Re\"" : "")\(extra)}
        """
    }

    static var mail: [Answer] {
        let clear = value("-previewPage") == "PhMailClear"
        let rows = (clear ? [] : [
            thread("t1", "Nora Whitfield", "Wants the quote before Friday", at(8, 2), lane: "needs", home: "customers", new: true, held: true),
            thread("t2", "Marcus Bell", "Asks for Thursday at 7 AM", at(7, 40), lane: "needs", home: "customers", new: true),
            thread("t3", "Ruth Castellan", "Weekly flowers for the front desk", at(7, 34), lane: "customers", new: true),
            thread("t6", "Tidewater Growers", "January price list", at(7, 10), lane: "other"),
            thread("t4", "Harbor & Pine", "Never got invoice 1042", at(15, 0, day: -1), lane: "needs", home: "customers", held: true),
            thread("t7", "Mill Street Trims", "Your receipt, $22.10", at(14, 0, day: -1), lane: "other"),
            thread("t8", "Beacon Insurance", "Your van policy ends January 20", at(13, 0, day: -1), lane: "other"),
            thread("t9", "Lena Ortiz", "Ribbon order came in short", at(12, 0, day: -1), lane: "team"),
            thread("t10", "Theo Park", "What the Harbor Road repairs cost", at(11, 0, day: -1), lane: "team"),
            thread("t5", "Jonas Lindqvist", "Thinking about the $480", at(10, 0, day: -2), lane: "customers"),
            thread("t11", "Lena Ortiz", "Holiday photos for the website", at(9, 0, day: -2), lane: "team"),
            thread("t12", "City Power", "December bill, $214", at(8, 0, day: -2), lane: "other"),
            thread("t13", "Hollis Farm", "Peonies from May 20", at(7, 0, day: -2), lane: "other"),
            thread("t14", "Sofia Reed", "Asks about a workshop in spring", at(7, 0, day: -3), lane: "snoozed", home: "customers", extra: ",\"back\":{\"kind\":\"snooze\",\"until\":\"\(at(8, 0, day: 1))\",\"now\":false}"),
        ]) + (1...(clear ? 26 : 19)).map { thread("d\($0)", "Shop \($0)", "Receipt", at(6, $0), lane: "other", group: "updates", extra: ",\"tidied\":\"b1\"") }
        if value("-previewPage") == "MailPlain" {
            return [Answer("GET", "/api/account/email/threads", """
            {"threads":[{"id":"t1","provider_thread_id":"t1","account_id":"m1","folder":"inbox","from_email":"nora@whitfield.example","from_name":null,"subject":null,"is_unread":true,"last_message_at":"\(at(8, 2))"},
            {"id":"t4","provider_thread_id":"t4","account_id":"m1","folder":"inbox","from_email":"hannah@harborpine.example","from_name":"Harbor & Pine","subject":"Invoice 1042","is_unread":false,"last_message_at":"\(at(15, 0, day: -1))"}],"has_more":true}
            """),
            Answer("POST", "/api/account/email/threads/headers", #"{"headers":{"t1":{"subject":"Wedding flowers, June 12","snippet":"Hi Alex","from_name":"Nora Whitfield"}}}"#)]
        }
        return [
            Answer("GET", "/api/account/email/lanes", "{\"lanes\":[],\"threads\":[\(rows.joined(separator: ","))],\"tidied_at\":\"\(at(6))\",\"more\":false,\"unread_asks\":0,\"settings\":{}}"),
            Answer("POST", "/api/account/email/auto-archive/b1/undo", #"{"restored":19,"failed":0,"gone":0}"#),
            Answer("POST", "/api/account/email/scheduled", #"{"scheduled":{"id":"s1"}}"#),
            Answer("GET", "/api/oauth/status", "{\"accounts\":[{\"id\":\"m1\",\"provider\":\"google\",\"capability\":\"email\",\"account_email\":\"alex@fernhill.example\",\"is_enabled\":true,\"is_primary\":true,\"workspace_ids\":[\"\(workspace.uuidString.lowercased())\"]}]}"),
            Answer("GET", "/api/account/email/threads/t1", """
            {"threadId":"t1","accountId":"m1","mailboxEmail":"alex@fernhill.example","subject":"Wedding flowers, June 12","trust":null,"contact":{"id":"c1","full_name":"Nora Whitfield","email":"nora@whitfield.example"},
            "messages":[{"id":"msg1","from":{"name":"Nora Whitfield","email":"nora@whitfield.example"},"to":[{"name":"Alex Rivera","email":"alex@fernhill.example"}],"cc":[],"subject":"Wedding flowers, June 12","date":"\(at(8, 2))","isDraft":false,
            "bodyHtml":null,"bodyText":"Hi Alex, it was so good to meet you yesterday. Could you send the quote before Friday? My mother wants to see it, and we’d like to book this week.\\n\\nNora","attachments":[]},
            {"id":"draft1","from":{"name":"Alex Rivera","email":"alex@fernhill.example"},"to":[{"name":"Nora Whitfield","email":"nora@whitfield.example"}],"cc":[],"subject":"Re: Wedding flowers, June 12","date":"\(at(8, 3))","isDraft":true,
            "bodyHtml":"<p>Hi Nora, here&rsquo;s the quote for June 12: $4,800 for the arch, 14 tables and the bouquets, with delivery.</p>","bodyText":null,"attachments":[]}]}
            """),
            Answer("GET", "/api/account/email/threads/t6", """
            {"threadId":"t6","accountId":"m1","mailboxEmail":"alex@fernhill.example","subject":"January price list","trust":null,"contact":null,
            "messages":[{"id":"msg5","from":{"name":"Alex Rivera","email":"alex@fernhill.example"},"to":[{"name":"Tidewater Growers","email":"sales@tidewater.example"}],"subject":"Prices","date":"\(at(16, 0, day: -1))","isDraft":false,"bodyText":"Could you send January’s prices?\\n\\nAlex","attachments":[]},
            {"id":"msg6","from":{"name":"Tidewater Growers","email":"sales@tidewater.example"},"to":[{"name":"Alex Rivera","email":"alex@fernhill.example"},{"name":"Theo Park","email":"theo@fernhill.example"}],"subject":"Re: Prices","date":"\(at(7, 10))","isDraft":false,
            "bodyHtml":"<img src='https://pictures.example/logo.png'><table width='600' style='background:#f3efe4'><tr><td style='padding:20px'><h2>January prices</h2><p>Tulips go up in February. <a href='https://tidewater.example/list'>See the list</a></p></td></tr></table>","bodyText":null,
            "attachments":[{"name":"January prices.pdf","size":184320,"mimeType":"application/pdf"}]}]}
            """),
        ]
    }

    /// The words that were said, with the email the agent wrote for them.
    static func showWritten() -> String {
        let words = "Tell Priya we’ll take the 400 tulips"
        ChatSessionStore.shared.general.setPreview([
            (.user, [.text(words)]),
            (.assistant, [.card(.email(EmailDraftCard(draftID: "d2", threadID: "t20", subject: "400 tulips a week", to: ["Priya Shah <priya@tidewater.example>"], cc: [], bcc: [],
                                                      body: "Hi Priya,\n\nWe’ll take the 400 stems a week, at the price you’re holding until March. Could the first ones come on Monday, January 11?\n\nAlex", isReply: false)))]),
        ])
        return words
    }
}
#endif
