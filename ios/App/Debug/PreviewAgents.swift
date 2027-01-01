#if DEBUG
extension PreviewServer {
    private static let t0 = "00000000-0000-4000-8000-0000000000a0"
    private static let t1 = "00000000-0000-4000-8000-0000000000a1"
    private static let t2 = "00000000-0000-4000-8000-0000000000a2"
    private static let t3 = "00000000-0000-4000-8000-0000000000a3"

    /// Home has its own list of agents, so this one stands only on these pages.
    static let agents: [Answer] = {
        guard let page = value("-previewPage"), agentsPages[page] != nil || settingsPages[page] != nil || page.hasPrefix("PhCard") else { return [] }
        let space = workspace.uuidString.lowercased()
        func seat(_ id: String, _ name: String, _ rest: String) -> String { #"{"id":"\#(id)","workspace_id":"\#(space)","name":"\#(name)",\#(rest)}"# }
        let joseph = seat(t0, "Assistant", #""is_system":true,"system_key":"assistant","fronts_only":false,"fronts":[],"reachable":true"#)
        let website = seat(t1, "The website agent", #""is_system":false,"fronts_only":true,"fronts":["Website care"],"reachable":true"#)
        let phone = seat(t2, "The phone agent", #""is_system":false,"fronts_only":true,"fronts":["Answers when you can’t"],"reachable":true"#)
        let books = seat(t3, "The bookkeeper", #""is_system":false,"fronts_only":true,"fronts":["Sorts receipts on Fridays"],"reachable":true"#)
        func job(_ id: String, _ who: String, _ title: String, _ status: String, _ rest: String = "") -> String {
            #"{"id":"\#(id)","workspace_id":"\#(space)","kind":"work","title":"\#(title)","status":"\#(status)","ai_team_member_id":"\#(who)","created_at":"\#(at(7))"\#(rest)}"#
        }
        func did(_ id: String, _ kind: String, _ title: String, _ about: String, _ hour: Int, _ minute: Int, day: Int = 0) -> String {
            #"{"id":"\#(id)","workspace_id":"\#(space)","kind":"\#(kind)","title":"\#(title)","status":"done","result_summary":"\#(about)","ai_team_member_id":"\#(t0)","created_at":"\#(at(hour, minute, day: day))","finished_at":"\#(at(hour, minute, day: day))"}"#
        }
        let done = [did("n1", "triage_reconcile", "Filed 26 emails", "Receipts, updates and two newsletters", 0, 3), did("n2", "email_drafts", "Wrote Nora’s quote", "From yesterday’s meeting", 0, 2),
                    did("n3", "email_drafts", "Wrote to Harbor & Pine", "It waits for your press", 0, 1), did("y1", "work_run", "Answered Victor Hale", "12 tables for Friday", 19, 40, day: -1),
                    did("y2", "work_run", "Nora, flower plan", "A doc", 17, 40, day: -1), did("y3", "work_run", "Valentine’s week, day by day", "A doc", 16, 12, day: -1),
                    did("y4", "work_run", "Checked your place on Google", "4th for “flower delivery elm street”", 14, 30, day: -1)]
            + (0..<27).map { did("d\($0)", "triage_reconcile", "Filed an email", "", 11, $0, day: -1) } + [did("dold", "triage_reconcile", "Filed an email", "", 11, 0, day: -3)]
        let working = page == "PhMyFree" ? "" : """
            {"id":"w1","workspace_id":"\(space)","kind":"work","title":"Compare peony prices for June","status":"running","current_step":"2 of 3 growers have answered","ai_team_member_id":"\(t0)","created_at":"\(at(7))"},
            {"id":"w2","workspace_id":"\(space)","kind":"work","title":"Get invoice 1042 paid","status":"running","current_step":"Harbor & Pine, $1,850. Second reminder is out.","ai_team_member_id":"\(t0)","created_at":"\(at(7))"},
            """
        return [
            Answer("GET", "/api/account/agent-work?light=1*", """
            {"light":true,"items":[\(working)\(job("w3", t1, "Making photos smaller on three pages", "running"))],
            "roster":[\(joseph),\(website),\(phone),\(books)]}
            """),
            Answer("GET", "/api/account/agent-work?teammate=\(t0)", #"{"teammate":\#(joseph),"loops":[{"id":"f1","name":"Order for the week"}],"items":[\#(done.joined(separator: ","))]}"#),
            Answer("GET", "/api/account/agent-work?teammate=\(t1)", """
            {"teammate":\(website),"items":[\(job("w3", t1, "Making photos smaller on three pages", "running", #","progress":{"done":2,"total":3}"#)),
            \(job("w4", t1, "Made the order form work on small phones", "needs_review")),\(job("w5", t1, "Put the spring prices up", "done", #","finished_at":"2026-12-15T16:00:00Z""#))]}
            """),
            Answer("GET", "/api/account/profile", #"{"id":"u1","email":"alex@fernhill.example","name":"Alex Rivera","assistant_name":"Joseph","agent_orb":{"color":"white","hat":"none","wear":"black"}}"#),
            Answer("GET", "/api/account/flows", """
            {"flows":[{"id":"f1","name":"Order for the week","description":"It waits for your press before it orders.","enabled":true,"trigger_type":"schedule",
            "trigger_config":{"kind":"schedule","cadence":"weekly","time":"18:00","weekday":0,"timezone":"America/New_York"},
            "actions":[{"id":"a1","type":"run_agent","enabled":true,"config":{"instructions":"Count the week’s orders and weddings"}},
            {"id":"a2","type":"run_agent","enabled":true,"config":{"instructions":"Check prices with three growers"}},
            {"id":"a3","type":"run_agent","enabled":true,"config":{"instructions":"Show the order, and wait for a yes"}}]}]}
            """),
            Answer("GET", "/api/account/flows/f1/runs", #"{"runs":[{"id":"r1","status":"success","fired_at":"2026-12-27T23:00:00Z"},{"id":"r2","status":"success","fired_at":"2026-12-20T23:00:00Z"}]}"#),
            Answer("GET", "/api/account/memory", """
            {"lines":[{"id":"m1","area":"calendar","scope":"workspace","status":"active","source":"edited","text":"No more than 8 tables in one day","created_at":"2026-12-12T15:00:00Z"},
            {"id":"m2","area":"actions","scope":"workspace","status":"active","source":"chat","text":"Deliveries start at 7:30, unless you say so","created_at":"2026-12-03T15:00:00Z"},
            {"id":"m3","area":"knowledge","scope":"workspace","status":"active","source":"chat","text":"Lena drives, Theo does repairs","created_at":"2026-12-02T15:00:00Z"},
            {"id":"m4","area":"crm","scope":"workspace","status":"active","source":"chat","text":"Tidewater holds your price until March","created_at":"2026-12-26T15:00:00Z"}]}
            """),
            Answer("GET", "/api/account/memory/profile", """
            {"facts":[{"id":"p1","text":"You like short emails that end with “Alex”","status":"active","source":"chat","importance":3,"created_at":"2026-12-05T15:00:00Z"},
            {"id":"p2","text":"Don’t book anything before 9","status":"active","source":"edited","importance":3,"created_at":"2026-11-20T15:00:00Z"},
            {"id":"p3","text":"Sundays are off, except in May","status":"active","source":"edited","importance":3,"created_at":"2026-11-20T15:00:00Z"}]}
            """),
        ]
    }()

    static let agentsPages: [String: [AppRoute]] = [
        "PhAgents": [.agents(.list)], "PhNewAgent": [.agents(.new)], "PhAgent": [.agents(.name)], "PhMyAgent": [.agents(.mine)], "PhMyDone": [.agents(.mine)], "PhMyFree": [.agents(.mine)], "PhVarAgent": [], "PhVarNotes": [], "PhVarDone": [], "PhName": [.agents(.name)],
        "PhVoice": [.agents(.voice)], "PhLook": [.agents(.look)], "PhKnows": [.agents(.knows)],
        "PhAgentWeb": [.agents(.agent(id: t1))], "PhAgentMore": [.agents(.agent(id: t1))], "PhFlow": [.agents(.flow(id: "f1"))],
    ]
}
#endif
