#if DEBUG
import Foundation

/// The made-up flower shop's to-dos, in the shapes the server sends.
extension PreviewServer {
    static func made(_ number: Int) -> UUID { UUID(uuidString: String(format: "00000000-0000-4000-8000-%012d", number))! }

    static var todo: [Answer] {
        let space = workspace.uuidString.lowercased(), me = made(2).uuidString
        func action(_ number: Int, _ title: String, _ due: String?, _ more: String = "") -> String {
            #"{"id":"\#(made(number))","user_id":"\#(me)","workspace_id":"\#(space)","title":"\#(title)","confirmation":"confirmed","all_day":true,"created_at":"\#(at(9, day: -1))","updated_at":"\#(at(9, day: -1))""#
                + (due.map { #","due_at":"\#($0)""# } ?? "") + more + "}"
        }
        let ribbon = #","description":"Dusty blue and ivory, five yards of each. Nora wants to see both on Friday.","original_transcript":"I’ll order both ribbons so you can see them.","source_capture_id":"\#(made(101))","project_id":"\#(made(202))""#
        var answers = [
            Answer("GET", "/rest/v1/actions", "[" + [action(11, "Order ribbon for Nora’s samples", at(0), ribbon), action(12, "Call about the van insurance", at(0)),
                                                     action(13, "Sign the Elm Street lease", at(0, day: 2)), action(14, "Pick photos for the spring page", at(0, day: 7))].joined(separator: ",") + "]"),
            Answer("GET", "/api/account/actions/\(made(11).uuidString.lowercased())", #"{"action":{"id":"\#(made(11))","project_id":"\#(made(202))","project_name":"June 12 wedding","source_capture_id":"\#(made(101))","source_capture_title":"Nora, wedding flowers"}}"#),
            Answer("GET", "/api/account/workspace", #"{"members":[{"id":"m0","display_name":"Alex Rivera","email":"alex@fernhill.example","is_you":true},{"id":"m1","display_name":"Theo Park","email":"theo@fernhill.example"},{"id":"m2","display_name":"Lena Ortiz","email":"lena@fernhill.example"}]}"#),
            Answer("GET", "/api/account/email/drafts/d1", #"{"draft":{"id":"d1","subject":"Your wedding flowers, June 12","to_emails":["nora@whitfield.example"],"cc_emails":[],"status":"pending_review","provider_draft_id":"d1","provider_thread_id":"tq","is_reply":false,"body_text":"Hi Nora,\n\nHere’s the quote for June 12: $4,800 for the arch, 14 tables and the bouquets, with delivery. A $1,200 deposit holds the date.\n\nAlex"}}"#),
            Answer("GET", "/api/oauth/status", """
            {"accounts":[{"id":"a1","provider":"google","capability":"email","account_email":"alex@fernhill.example","is_enabled":true,"is_primary":true,"workspace_ids":["\(workspace.uuidString)"]},
            {"id":"a2","provider":"google","capability":"calendar","account_email":"alex@fernhill.example","is_enabled":true,"workspace_ids":["\(workspace.uuidString)"]}]}
            """),
            Answer("GET", "/api/account/activity/w1", #"{"item":{"id":"w1","title":"Compare peony prices for June","status":"running","current_step":"Calls them at 11 if nothing comes","created_at":"\#(at(9, day: -1))","agent_run_id":"r1","ai_team_member_id":"t0","source":{"action_id":"\#(made(19))"},"plan":{"steps":[{"text":"Wrote to three growers","status":"done"},{"text":"Two have answered","status":"done"},{"text":"Waiting for Bright Acre","status":"in_progress"},{"text":"Show you all three side by side","status":"pending"}]}}}"#),
            Answer("GET", "/api/account/activity/marcus", #"{"item":{"id":"marcus","title":"Pick a time for Larkspur","status":"needs_input","created_at":"\#(at(7, 41))","agent_run_id":"r2","ai_team_member_id":"t0","needs":{"kind":"question","questions":[{"question":"Lena starts at 7:30, so 7 AM needs Theo. He’s free until 9.","options":[{"label":"Keep 8 AM"},{"label":"Ask Theo"}]}]}}}"#),
        ]
        let page = value("-previewPage") ?? ""
        guard page.hasPrefix("PhTodo") || page.hasPrefix("PhCard") || ["PhRibbon", "PhFace", "PhDay", "PhWorkMore", "PhCaps"].contains(page) || ["PhCap", "PhShare", "PhProject"].contains(where: page.hasPrefix) else { return answers }
        let clear = page == "PhTodoClear", bought = page == "PhRibbon" || page == "PhFace"
        let quote = #"{"id":"quote","workspace_id":"\#(space)","kind":"draft_email","title":"Send Nora the wedding quote","why":"\#(page == "PhTodoOpen" ? "Joseph wrote it from yesterday’s meeting." : "$4,800")","payload":{"email_to_name":"Nora Whitfield","draft_id":"d1","capture_id":"\#(made(101))","capture_title":"Nora, wedding flowers"},"created_at":"\#(at(8, 3))"}"#
        let victor = #"{"id":"victor","workspace_id":"\#(space)","kind":"question","title":"Answer Victor Hale","why":"12 tables on Friday","payload":{},"created_at":"\#(at(6))"}"#
        let order = #"{"id":"ribbon","workspace_id":"\#(space)","kind":"approval","title":"Order ribbon for Nora’s samples","why":"Here by Thursday, a day before Nora comes.","payload":{"display_text":"$38.40 from Mill Street Trims","tool":"browser_purchase","input":{"merchant":"Mill Street Trims","items":[{"name":"Dusty blue silk, 5 yards","price":"$19.20"},{"name":"Ivory silk, 5 yards","price":"$19.20"}]}},"created_at":"\#(at(8, 9))"}"#
        let cards = clear ? [] : bought ? [order] : page == "PhTodoSent" ? [victor] : [quote, victor]
        let asks = clear || bought ? "" : #"{"id":"marcus","workspace_id":"\#(space)","kind":"work","status":"needs_input","title":"\#(page == "PhTodoTwo" ? "Pick a time for Larkspur" : "Pick a time for Larkspur, Thursday")","current_step":"\#(page == "PhTodoTwo" ? "Marcus asked this morning to have Thursday’s flowers at 7 AM." : "7 or 8 AM")","ai_team_member_id":"t0","created_at":"\#(at(7, 41))"},"#
        answers += [
            // Longer than home's paths, so To do has its own words.
            Answer("GET", "/api/account/attention-items*", #"{"items":[],"asks":[\#(cards.joined(separator: ","))]}"#),
            Answer("GET", "/api/account/agent-work?light=1*", #"{"light":true,"items":[\#(asks){"id":"w1","workspace_id":"\#(space)","kind":"work","status":"running","title":"Compare peony prices for June","current_step":"\#(page.hasPrefix("PhProject") ? "about $3,000" : "2 of 3 growers have answered")","ai_team_member_id":"t0","created_at":"\#(at(7))","source":{"action_id":"\#(made(19))"}},{"id":"w2","workspace_id":"\#(space)","kind":"work","status":"running","title":"Get invoice 1042 paid","current_step":"Harbor & Pine, $1,850. Second reminder is out.","ai_team_member_id":"t0","created_at":"\#(at(6))"}],"roster":[{"id":"t0","workspace_id":"\#(space)","name":"Joseph","is_system":true}]}"#),
        ]
        if clear { answers.insert(Answer("GET", "/rest/v1/actions", "[]"), at: 0) }
        return answers
    }

    static var todoPages: [String: [AppRoute]] {
        MainActor.assumeIsolated {
            let page = value("-previewPage") ?? ""
            // The preview itself opens To do for PhTodo alone.
            if ["PhTodoTalk", "PhTodoSent", "PhTodoClear", "PhTodoShow"].contains(page) { AppRouter.shared.place = .todo }
            if page == "PhTodoSent" { Toasts.shared.show("Sent to Nora", seconds: 60) {} }
        }
        let mine: [AppRoute] = [.todo(.action(id: made(11)))], work: [AppRoute] = [.todo(.work(id: "w1"))], ribbon: [AppRoute] = [.todo(.needs(id: "ribbon"))]
        return ["PhTodoFour": [.todo(.needs(id: "draft:d4"))], "PhTodoOpen": [.todo(.needs(id: "quote"))], "PhTodoTwo": [.todo(.needs(id: "marcus"))], "PhTodoMine": mine, "PhTodoMore": mine, "PhDay": mine,
                "PhTodoWork": work, "PhWorkMore": work, "PhRibbon": ribbon, "PhFace": ribbon,
                "PhTodo": [], "PhTodoTalk": [], "PhTodoSent": [], "PhTodoClear": [], "PhTodoShow": []]
    }
}
#endif
