#if DEBUG
extension PreviewServer {
    private static let t0 = "00000000-0000-4000-8000-0000000000a0"
    private static let t1 = "00000000-0000-4000-8000-0000000000a1"
    private static let t2 = "00000000-0000-4000-8000-0000000000a2"
    private static let t3 = "00000000-0000-4000-8000-0000000000a3"

    /// Home has its own list of agents, so this one stands only on these pages.
    static let agents: [Answer] = {
        guard let page = value("-previewPage"), agentsPages[page] != nil || settingsPages[page] != nil else { return [] }
        let space = workspace.uuidString.lowercased()
        func seat(_ id: String, _ name: String, _ rest: String) -> String { #"{"id":"\#(id)","workspace_id":"\#(space)","name":"\#(name)",\#(rest)}"# }
        let joseph = seat(t0, "Assistant", #""is_system":true,"system_key":"assistant","fronts_only":false,"fronts":[],"reachable":true"#)
        let website = seat(t1, "The website agent", #""is_system":false,"fronts_only":true,"fronts":["Website care"],"reachable":true"#)
        let phone = seat(t2, "The phone agent", #""is_system":false,"fronts_only":true,"fronts":["Answers when you can’t"],"reachable":true"#)
        let books = seat(t3, "The bookkeeper", #""is_system":false,"fronts_only":true,"fronts":["Sorts receipts on Fridays"],"reachable":true"#)
        func job(_ id: String, _ who: String, _ title: String, _ status: String, _ rest: String = "") -> String {
            #"{"id":"\#(id)","workspace_id":"\#(space)","kind":"work","title":"\#(title)","status":"\#(status)","ai_team_member_id":"\#(who)","created_at":"\#(at(7))"\#(rest)}"#
        }
        let done = (0..<31).map { job("d\($0)", t0, "Filed an email", "done", #","finished_at":"\#(at(11, $0, day: -1))""#) } + [job("dold", t0, "Filed an email", "done", #","finished_at":"\#(at(11, day: -3))""#)]
        return [
            Answer("GET", "/api/account/agent-work?light=1*", """
            {"light":true,"items":[\(job("w1", t0, "Peony prices", "running")),\(job("w2", t0, "Invoice 1042", "running")),\(job("w3", t1, "Making photos smaller on three pages", "running"))],
            "roster":[\(joseph),\(website),\(phone),\(books)]}
            """),
            Answer("GET", "/api/account/agent-work?teammate=\(t0)", #"{"teammate":\#(joseph),"items":[\#(done.joined(separator: ","))]}"#),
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
        "PhAgents": [.agents(.list)], "PhNewAgent": [.agents(.new)], "PhAgent": [.agents(.mine)], "PhName": [.agents(.name)],
        "PhVoice": [.agents(.voice)], "PhLook": [.agents(.look)], "PhKnows": [.agents(.knows)],
        "PhAgentWeb": [.agents(.agent(id: t1))], "PhAgentMore": [.agents(.agent(id: t1))], "PhFlow": [.agents(.flow(id: "f1"))],
    ]
}
#endif
