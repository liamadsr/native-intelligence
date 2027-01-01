import Foundation

/// An app the website knows how to connect.
struct ConnectorApp: Identifiable, Equatable {
    enum Way: Equatable {
        /// Its sign-in page opens in this app: "google" or "microsoft".
        case here
        /// Connected on the website, on this page of its settings.
        case website(String)
    }

    let id: String
    let name: String
    let about: String
    /// The tile's color.
    let color: UInt32
    let way: Way
    /// Where its MCP server is, if that is what it is.
    var host: String?
    /// Everything of its that isn't a plain read asks first, always.
    var alwaysAsks = false

    /// The app whose server this address is, by its host alone.
    static func at(_ address: String) -> ConnectorApp? {
        guard let host = URL(string: address)?.host()?.lowercased() else { return nil }
        return all.first { $0.host == host }
    }

    /// What can still be added: not what is there already, and Google and Microsoft again for another account.
    /// - Parameters:
    ///   - providers: the services with an account here ("google", "slack").
    ///   - addresses: the MCP servers that are here.
    static func toAdd(providers: Set<String>, addresses: [String]) -> [ConnectorApp] {
        let hosts = Set(addresses.compactMap { URL(string: $0)?.host()?.lowercased() })
        return all.filter { app in
            if app.way == .here { return true }
            return !providers.contains(app.id) && !(app.host.map(hosts.contains) ?? false)
        }
    }

    /// Every word typed is in its name or its line.
    static func fits(_ words: String, _ name: String, _ about: String) -> Bool {
        let line = "\(name) \(about)"
        return words.split(whereSeparator: \.isWhitespace).allSatisfy { line.localizedStandardContains($0) }
    }

    private static func server(_ id: String, _ name: String, _ about: String, _ color: UInt32, _ host: String, asks: Bool = false) -> ConnectorApp {
        ConnectorApp(id: id, name: name, about: about, color: color, way: .website(""), host: host, alwaysAsks: asks)
    }

    /// The website's own list (`web/src/lib/mcp-client/suggested.ts` and `integrations/catalog.ts`): the best known first.
    static let all: [ConnectorApp] = [
        ConnectorApp(id: "google", name: "Google", about: "Gmail and calendar", color: 0x1A73E8, way: .here),
        ConnectorApp(id: "microsoft", name: "Microsoft", about: "Outlook mail and calendar", color: 0x2F6BFF, way: .here),
        ConnectorApp(id: "slack", name: "Slack", about: "Messages and channels", color: 0x6A3D8F, way: .website("slack")),
        server("notion", "Notion", "Pages and databases", 0x3A3A3A, "mcp.notion.com"),
        server("airtable", "Airtable", "Tables", 0xB8642A, "mcp.airtable.com"),
        server("calendly", "Calendly", "Booking links", 0x0A6B5C, "mcp.calendly.com", asks: true),
        server("klaviyo", "Klaviyo", "Email lists", 0x2E7D4F, "mcp.klaviyo.com", asks: true),
        server("webflow", "Webflow", "Your website’s pages", 0x4A5BD0, "mcp.webflow.com", asks: true),
        ConnectorApp(id: "hubspot", name: "HubSpot", about: "Contacts and deals", color: 0xC2492B, way: .website("hubspot/crm")),
        server("wix", "Wix", "Sites, stores and bookings", 0x2B2B2B, "mcp.wix.com", asks: true),
        server("zapier", "Zapier", "What you automated there", 0xC4480A, "mcp.zapier.com", asks: true),
        server("amplitude", "Amplitude", "Product charts", 0x2456C7, "mcp.amplitude.com"),
        ConnectorApp(id: "asana", name: "Asana", about: "Tasks", color: 0xB94A4C, way: .website("asana/tasks")),
        server("atlassian", "Atlassian", "Jira and Confluence", 0x1558BC, "mcp.atlassian.com"),
        server("attio", "Attio", "Customers, notes and tasks", 0x33363D, "mcp.attio.com"),
        ConnectorApp(id: "brevo", name: "Brevo", about: "Contacts", color: 0x0B7A4B, way: .website("brevo/contacts")),
        server("clickhouse", "ClickHouse", "Databases and queries", 0x6B5D00, "mcp.clickhouse.cloud"),
        server("clickup", "ClickUp", "Tasks and docs", 0x6647C9, "mcp.clickup.com"),
        server("close", "Close", "Leads and sales", 0x2A5BB8, "mcp.close.com", asks: true),
        server("contentful", "Contentful", "Your website’s content", 0x2C62B5, "mcp.contentful.com", asks: true),
        server("egnyte", "Egnyte", "Files and folders", 0x0B7268, "mcp-server.egnyte.com", asks: true),
        server("fireflies", "Fireflies", "Meeting notes", 0x7A3BB5, "api.fireflies.ai"),
        ConnectorApp(id: "github", name: "GitHub", about: "Code and issues", color: 0x24292F, way: .website("github/github")),
        server("gitlab", "GitLab", "Code and issues", 0xB5431B, "gitlab.com", asks: true),
        server("granola", "Granola", "Meeting notes", 0x5A6B1F, "mcp.granola.ai"),
        server("guru", "Guru", "What your team knows", 0xA83A4A, "mcp.api.getguru.com"),
        server("jam", "Jam", "Bug reports", 0x8A3A8F, "mcp.jam.dev"),
        server("linear", "Linear", "Issues and projects", 0x4F58B8, "mcp.linear.app"),
        server("make", "Make", "What you automated there", 0x7A2BB8, "mcp.make.com", asks: true),
        server("miro", "Miro", "Boards and diagrams", 0x7A6200, "mcp.miro.com"),
        server("monday", "monday.com", "Boards and updates", 0xB5374F, "mcp.monday.com"),
        server("posthog", "PostHog", "Product analytics", 0xA85A08, "mcp.posthog.com", asks: true),
        server("postman", "Postman", "API collections", 0xB84A22, "mcp.postman.com", asks: true),
        server("sentry", "Sentry", "Errors and releases", 0x4B3A78, "mcp.sentry.dev"),
        server("supabase", "Supabase", "Databases", 0x1F7A52, "mcp.supabase.com", asks: true),
        server("supermetrics", "Supermetrics", "Marketing numbers", 0x2D5FA8, "mcp.supermetrics.com"),
        server("typefully", "Typefully", "Social posts", 0x2F5E8C, "mcp.typefully.com", asks: true),
    ]
}
