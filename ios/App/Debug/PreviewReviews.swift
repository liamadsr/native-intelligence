#if DEBUG
extension PreviewServer {
    static let reviews: [Answer] = {
        let sha = String(repeating: "a", count: 40)
        let ready = """
        {"id":"p41","repo":"fernhill/website","number":41,"title":"Make the order form work on small phones","url":"https://github.example/fernhill/website/pull/41","state":"open","draft":false,"mergeable":"MERGEABLE","mergeState":"CLEAN","checks":"SUCCESS","changedFiles":2,"headSha":"\(sha)","author":{"login":"website-agent"},"permission":"WRITE","mergeMethods":["squash"]}
        """
        let list = """
        {"viewer":{"login":"alex"},"total":3,"prs":[\(ready),
        {"id":"p42","repo":"fernhill/website","number":42,"title":"Smaller photos on three pages","state":"open","draft":false,"checks":"PENDING","changedFiles":5},
        {"id":"p43","repo":"fernhill/website","number":43,"title":"A page for weddings","state":"open","draft":true,"checks":null,"changedFiles":3}]}
        """
        return [
            Answer("GET", "/api/account/github/reviews", list),
            Answer("GET", "/api/account/github/reviews?state=closed", #"{"total":18,"prs":[]}"#),
            Answer("GET", "/api/account/github/reviews/pull", """
            {"pr":\(ready),"body":"The button was cut off on phones like an iPhone SE. Now it fits, and the boxes are easier to press.",
            "checks":[{"name":"Tested on 6 phones","outcome":"success"},{"name":"Build","outcome":"success"}],
            "files":[{"filename":"src/order-form.css","status":"modified","additions":12,"deletions":4,"patch":"@@ -1,3 +1,3 @@\\n .button {\\n-  width: 150%;\\n+  width: 100%;\\n }"},{"filename":"src/order-form.html","status":"modified","additions":3,"deletions":3}],"mergeBlocker":null}
            """),
        ]
    }()
    static let reviewsPages: [String: [AppRoute]] = [
        "PhReviews": [.reviews(.list)], "PhRevFilter": [.reviews(.list)], "PhChange": [.reviews(.change(repo: "fernhill/website", number: 41))],
    ].merging(TeamChatFixture.pages) { a, _ in a }
}
#endif
