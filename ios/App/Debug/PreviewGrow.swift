#if DEBUG
extension PreviewServer {
    static let grow: [Answer] = [
        Answer("GET", "/api/account/website/keep", """
        {"site":{"url":"https://fernhillflowers.example","host":"fernhillflowers.example","kept":true},"canChange":true,"github":true,
        "forms":[{"id":"fo1","name":"Order form","maker":"code","state":"working","gone":false,"thisMonth":22,"lost":0,"usual":14}],
        "change":{"id":"c1","kind":"edit","state":"awaiting_yes","card":"k1","now":null,"next":"Add a page for weddings","previewUrl":"https://preview.fernhillflowers.example/weddings"},
        "changed":[{"id":"h1","at":"2026-12-15T15:00:00Z","title":"Spring prices on the front page","undo":true},{"id":"h2","at":"2026-11-02T15:00:00Z","title":"New hours on Our shops","undo":false}]}
        """),
        Answer("GET", "/api/account/seo/google/status", #"{"analytics":{"state":"ready"},"search_console":{"state":"not_connected"}}"#),
        Answer("POST", "/api/account/seo/google/analytics/report", """
        {"kind":"table","rows":[{"sessions":200,"pagePath":"/","screenPageViews":240},{"sessions":"112","pagePath":"/our-shops","screenPageViews":"61"}]}
        """),
        Answer("GET", "/api/account/sequences", """
        {"sequences":[{"id":"q1","name":"Restaurants near Elm Street","status":"active","enrollment_counts":{"total":7,"active":2,"replied":5}},
        {"id":"q2","name":"More restaurants","status":"draft","enrollment_counts":{"total":2,"active":2,"replied":0}}]}
        """),
        Answer("GET", "/api/account/sequences/q1", """
        {"sequence":{"id":"q1","name":"Restaurants near Elm Street","status":"active"},"steps":[{"id":"st1","step_order":1,"subject":"Flowers for your front table","body":"Hi","is_active":true,"counts":{"sent":7}}],
        "enrollments":[\(["Olive & Reed", "Bistro Tamsin", "Corner Kitchen", "North Star Diner", "Pavia"].enumerated().map { #"{"id":"n\#($0)","status":"exited","exit_reason":"replied","current_step_order":1,"updated_at":"2026-12-29T15:00:00Z","contact":{"full_name":"\#($1)"}}"# }.joined(separator: ",")),
        {"id":"n8","status":"active","current_step_order":1,"updated_at":"2026-12-28T15:00:00Z","contact":{"full_name":"Maple Grill"}},{"id":"n9","status":"active","current_step_order":1,"updated_at":"2026-12-28T15:00:00Z","contact":{"full_name":"Saltbox"}}]}
        """),
        Answer("GET", "/api/account/sequences/q2", """
        {"sequence":{"id":"q2","name":"More restaurants","status":"draft"},"steps":[{"id":"st2","step_order":1,"subject":"Flowers for your front table","is_active":true,
        "body":"Hi {{first_name|there}}, I run the flower shop around the corner on Elm Street. Could I bring by a small arrangement for your front table on Thursday? No charge."}],
        "enrollments":[\((1...22).map { #"{"id":"m\#($0)","status":"active","current_step_order":0,"contact_email":"hello\#($0)@restaurant.example"}"# }.joined(separator: ","))]}
        """),
        Answer("GET", "/api/account/prospecting/lists", """
        {"lists":[{"id":"l1","name":"Wedding venues within 30 miles","entry_counts":{"total":31,"saved":12,"dismissed":0}},{"id":"l2","name":"Offices with a front desk","entry_counts":{"total":0}}]}
        """),
        Answer("GET", "/api/account/prospecting/lists/l1", """
        {"entries":[{"id":"e1","kind":"company","stage":"saved","candidate":{"name":"Birch Hill Barn","one_liner":"A barn for weddings","email":"hello@birchhill.example"}},
        {"id":"e2","kind":"company","stage":"discovered","candidate":{"name":"The Mill Room","one_liner":"A big room by the river"}}]}
        """),
        Answer("GET", "/api/account/seo/rank/trackers", #"{"trackers":{"rows":[{"id":"r1","domain":"fernhillflowers.example","latest_run":{"status":"completed"}}]},"configured":true}"#),
        Answer("GET", "/api/account/seo/rank/trackers/r1/keywords", """
        {"rows":[{"id":"k1","keyword":"flower delivery elm street","pinned":true,"mobile":{"status":"ranked","position":4,"previous_position":9}},
        {"id":"k2","keyword":"fernhill flower shop","mobile":{"status":"ranked","position":1,"previous_position":1}},
        {"id":"k3","keyword":"wedding flowers near me","mobile":{"status":"ranked","position":27,"previous_position":31}}]}
        """),
        Answer("GET", "/api/account/seo/rank/trackers/r1/history", """
        {"history":{"keyword_id":"k1","keyword":"flower delivery elm street","series":{"desktop":null,"mobile":[\([9, 10, 8, 8, 6, 5, 4].enumerated().map { #"{"run_id":"x\#($0)","checked_at":"\#(at(9, day: -42 + 7 * $0))","position":\#($1)}"# }.joined(separator: ","))]}}}
        """),
        Answer("GET", "/api/account/seo/audits", #"{"audits":[{"id":"u1","status":"completed"}]}"#),
        Answer("GET", "/api/account/seo/audits/u1", """
        {"audit":{"id":"u1","status":"completed"},"issues":[{"type":"slow_pages","severity":"warning","title":"Three pages load slowly on phones","explanation":"People leave when a page takes more than a few seconds.","how_to_fix":"Make the photos on these pages smaller.","count":3},
        {"type":"missing_title","severity":"critical","title":"One page has no title","explanation":"Google shows the title in its results.","how_to_fix":"Give the page a short title that says what is on it.","count":1}]}
        """),
    ]

    static let growPages: [String: [AppRoute]] = [
        "PhSite": [.grow(.website)], "PhSiteLook": [.grow(.sitePage(url: "https://fernhillflowers.example", title: "Front page"))], "PhSiteWed": [.grow(.siteChange)],
        "PhOut": [.grow(.outreach)], "PhOutList": [.grow(.list(id: "q1"))], "PhNewOut": [.grow(.newOutreach)],
        "OutPeople": [.grow(.people(id: "l1", name: "Wedding venues within 30 miles"))],
        "PhSeo": [.grow(.seo)], "PhSeoOne": [.grow(.keyword(tracker: "r1", id: "k1"))], "PhSeoHours": [.grow(.seoIssue(audit: "u1", type: "slow_pages"))],
    ]

    /// Stands in for the website in its frame.
    static let sitePage = """
    <meta name="viewport" content="width=device-width"><body style="margin:0;background:#fbf7f0;color:#2b2622;font:16px -apple-system">
    <nav style="padding:16px 18px;font-weight:600">Fernhill</nav><div style="height:230px;background:#3f6f57"></div>
    <h2 style="font:32px/37px Georgia;padding:22px 20px 0;margin:0">Flowers from two streets away</h2><p style="padding:0 20px">Cut this morning. Delivered today if you order by 2.</p></body>
    """
}
#endif
