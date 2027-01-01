import Foundation

@main
enum ConnectorTests {
    static var failures = 0
    static func check(_ ok: Bool, _ what: String, line: Int = #line) {
        if ok { return }
        failures += 1
        print("✗ line \(line): \(what)")
    }

    static func main() throws {
        names(); try permissions(); try vetted(); try state(); add(); typed()
        if failures > 0 { print("\(failures) failed"); exit(1) }
        print("connector rules: all passed")
    }

    static func server(_ fields: String, url: String = "https://stock.fernhill.example/mcp") throws -> ConnectorServer {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        return try decoder.decode(ConnectorServer.self, from: Data(#"{"id":"s1","display_name":"Shop stock","server_url":"\#(url)","is_enabled":true\#(fields.isEmpty ? "" : ",")\#(fields)}"#.utf8))
    }

    static func tool(_ name: String, reads: Bool? = nil, destroys: Bool? = nil, title: String? = nil) -> ConnectorTool {
        ConnectorTool(name: name, annotations: .init(readOnlyHint: reads, destructiveHint: destroys, title: title))
    }

    static func names() {
        check(tool("get_draft_email").title == "Get draft email", "underscores")
        check(tool("getDraftEmail").title == "Get draft email", "camel case")
        check(tool("list-JIRA-issues").title == "List JIRA issues", "capitals stay")
        check(tool("x", title: " See what’s in stock ").title == "See what’s in stock", "its own title")
        check(tool("__").title == "__", "nothing to read")
        for name in ["get_item", "getJiraIssue", "ListThings", "search-code", "fetch", "searchable", "view.page"] { check(ConnectorTool.readsByName(name), name) }
        for name in ["getaway_book", "create_item", "delete", "viewer_ban", "update_list", "findings_drop"] { check(!ConnectorTool.readsByName(name), name) }
    }

    static func permissions() throws {
        let fresh = try server(#""allowed_tools":["get_stock","set_count"],"require_approval_tools":["set_count"],"tools_cache":[{"name":"get_stock"},{"name":"set_count"},{"name":"get_new"}]"#)
        check(fresh.permission(tool("get_stock")) == .allow, "a plain read runs")
        check(fresh.permission(tool("set_count")) == .ask, "a change asks")
        check(fresh.permission(tool("get_new")) == .blocked && fresh.isNew(tool("get_new")), "a tool it added later is blocked, a read too")
        check(fresh.about == "MCP server, 3 tools", "how many")

        let listedNever = try server("")
        check(listedNever.permission(tool("get_stock")) == .allow && !listedNever.isNew(tool("get_stock")), "no list yet blocks nothing")
        check(listedNever.about == "MCP server", "no tools")
        check(listedNever.permission(tool("wipe", reads: true)) == .ask, "a stranger’s word that it only reads isn’t believed")
        check(listedNever.permission(tool("get_it", destroys: true)) == .ask, "but its word that it changes things is")

        let picked = try server(#""disabled_tools":["get_a"],"approval_free_tools":["set_b"],"require_approval_tools":["get_c"],"allowed_tools":["get_a","set_b","get_c"]"#)
        check(picked.permission(tool("get_a")) == .blocked, "blocked")
        check(picked.permission(tool("set_b")) == .allow, "allowed by the person")
        check(picked.permission(tool("get_c")) == .ask, "asks, by the person")
        check(picked.onlyReads(tool("get_c")) && !picked.onlyReads(tool("set_b")), "the group is what it does, not what was picked")
    }

    static func vetted() throws {
        let notion = try server("", url: "https://mcp.notion.com/mcp")
        check(notion.app?.id == "notion" && notion.permission(tool("notion-fetch", reads: true)) == .allow, "a known app’s word counts")
        check(notion.permission(tool("notion-update")) == .ask, "and its changes ask")
        let posts = try server(#""approval_free_tools":["create_draft"]"#, url: "https://mcp.typefully.com/mcp")
        check(posts.permission(tool("create_draft", reads: true)) == .ask && !posts.canAlwaysAllow(tool("create_draft", reads: true)), "a post always asks")
        check(posts.canAlwaysAllow(tool("list_drafts")), "looking doesn’t")
        check(try server("", url: "https://mcp.notion.com.evil.example/mcp").app == nil, "a look-alike isn’t the app")
        let github = try server("", url: "https://api.githubcopilot.com/mcp/x/repos/readonly")
        check(github.permission(tool("anything")) == .allow && github.permission(tool("anything", reads: false)) == .ask, "GitHub’s read-only address")
        check(try server("", url: "https://api.githubcopilot.com/mcp/").permission(tool("anything")) == .ask, "and its other one")
    }

    static func state() throws {
        check(try server(#""reauth_required_at":"2026-01-01T00:00:00Z""#).needsSignIn, "marked")
        check(try !server(#""reauth_required_at":null,"last_error":"Token expired""#).needsSignIn, "the mark alone decides")
        check(try server(#""last_error":"The token expired""#).needsSignIn, "without the mark, its words")
        check(try server(#""last_error":"""#).problem == nil, "an empty problem is none")
        check(try server("").isOn, "on")
    }

    static func add() {
        let first = ConnectorApp.toAdd(providers: ["google", "slack"], addresses: ["https://MCP.notion.com/mcp"]).map(\.id)
        check(first.contains("google"), "another Google account")
        check(!first.contains("slack") && !first.contains("notion"), "not what is there")
        check(first.contains("airtable"), "the rest")
        check(Set(ConnectorApp.all.map(\.id)).count == ConnectorApp.all.count, "each once")
        check(ConnectorApp.fits("outlook mail", "Microsoft", "Outlook mail and calendar") && ConnectorApp.fits(" ", "a", "b") && !ConnectorApp.fits("outlook x", "Microsoft", "Outlook"), "search")
    }

    static func typed() {
        check((try? NewServer.address(" https://a.example/mcp ")) == "https://a.example/mcp", "trimmed")
        check((try? NewServer.address("a.example/mcp")) == "https://a.example/mcp", "https by itself")
        for bad in ["", "http://a.example", "https://", "ftp://a.example", "two words"] { check((try? NewServer.address(bad)) == nil, "not “\(bad)”") }
        check(NewServer.transport("https://a.example/sse/") == "sse" && NewServer.transport("https://a.example/mcp") == "streamable_http", "kind")
        check((try? NewServer.name("  ")) == nil && (try? NewServer.name(" Shop ")) == "Shop" && (try? NewServer.name(String(repeating: "a", count: 101))) == nil, "name")
        check(NewServer.words("bad tok-1 here", hiding: "tok-1") == "bad ••• here" && NewServer.words("fine", hiding: "") == "fine", "the token is never in the words")
    }
}
