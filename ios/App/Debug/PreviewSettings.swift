#if DEBUG
extension PreviewServer {
    static let settings: [Answer] = [
        Answer("GET", "/api/billing/status", #"{"plan":{"id":"free","display_name":"Free"},"free_account":true}"#),
        Answer("GET", "/api/account/autonomy/earned", """
        {"enabled":true,"mode":"graduate","kinds":[{"key":"file_mail|email|self","label":"File and archive mail","level":"quiet"},{"key":"calendar|event|self","label":"Change your calendar","level":"tell"}],"actions":[]}
        """),
        Answer("GET", "/api/account/payments", #"{"available":true,"connected":true,"chargesEnabled":true}"#),
        Answer("GET", "/api/account/integrations/slack", #"{"configured":true,"installations":[]}"#),
        Answer("GET", "/api/account/website/keep", #"{"site":{"host":"fernhillflowers.example"}}"#),
        Answer("GET", "/api/account/mcp-servers", "{\"servers\":[\(shopStock)]}"),
        Answer("POST", "/api/account/mcp-servers", "{\"server\":\(shopStock)}"),
        Answer("POST", "/api/account/mcp-servers/s1/refresh-tools", "{\"server\":\(shopStock),\"tool_count\":4,\"new_tools\":[]}"),
    ]
    private static let shopStock = """
    {"id":"s1","display_name":"Shop stock","server_url":"https://stock.fernhillflowers.example/mcp","is_enabled":true,"auth_type":"bearer","reauth_required_at":null,
    "allowed_tools":["get_stock","find_item","set_count","delete_item"],"disabled_tools":["delete_item"],"require_approval_tools":["set_count","delete_item"],
    "tools_cache":[{"name":"get_stock","annotations":{"title":"See what’s in stock"}},{"name":"find_item","annotations":{"title":"Find an item"}},
    {"name":"set_count","annotations":{"title":"Change a count"}},{"name":"delete_item","annotations":{"title":"Delete an item"}}]}
    """
    static let settingsPages: [String: [AppRoute]] = [
        "PhSettings": [.settings(.main)], "PhMe": [.settings(.me)], 
        "PhSignOut": [.settings(.me)], "PhSpacesMe": [.settings(.main)], "PhConnected": [.settings(.connected)], "PhSide": [.settings(.side)],
        "PhAppGo": [.settings(.connected)], "PhMcpAdd": [.settings(.connected), .settings(.newServer)],
        "PhMcpOne": [.settings(.connected), .settings(.server(id: "s1", name: "Shop stock"))], "PhMcpOff": [.settings(.connected), .settings(.server(id: "s1", name: "Shop stock"))],
        "PhSetAllow": [.settings(.allowed)], "PhSetTalk": [.settings(.talking)], "PhSetNotify": [.settings(.notifications)], "PhSetPhone": [.settings(.phone)],
        "PhModel": [.agents(.name)], "PhSpeech": [.settings(.speech)], "PhSpeechLang": [.settings(.speech)], "PhSpeechGet": [.settings(.speech)],
        "PhSpeechNo": [.settings(.speech)],
    ]
}
#endif
