#if DEBUG
extension PreviewServer {
    static let settings: [Answer] = [
        Answer("GET", "/api/billing/status", #"{"plan":{"id":"free","display_name":"Free"},"free_account":true}"#),
        Answer("GET", "/api/account/autonomy/earned", """
        {"enabled":true,"mode":"graduate","kinds":[{"key":"file_mail|email|self","label":"File and archive mail","level":"quiet"},{"key":"calendar|event|self","label":"Change your calendar","level":"tell"}],"actions":[]}
        """),
        Answer("GET", "/api/oauth/status", """
        {"accounts":[{"id":"o1","provider":"google","capability":"email","account_email":"alex@fernhillflowers.example","is_enabled":true},
        {"id":"o2","provider":"google","capability":"calendar","account_email":"alex@fernhillflowers.example","is_enabled":true}]}
        """),
        Answer("GET", "/api/account/payments", #"{"available":true,"connected":true,"chargesEnabled":true}"#),
        Answer("GET", "/api/account/integrations/slack", #"{"configured":true,"installations":[]}"#),
        Answer("GET", "/api/account/mcp-servers", #"{"servers":[{"id":"s1","display_name":"QuickBooks","server_url":"https://quickbooks.example/mcp","is_enabled":false}]}"#),
    ]
    static let settingsPages: [String: [AppRoute]] = [
        "PhSettings": [.settings(.main)], "PhMe": [.settings(.me)], "PhNotify": [.settings(.notifications)], "PhQuiet": [.settings(.notifications)],
        "PhSignOut": [.settings(.me)], "PhSpacesMe": [.settings(.me)], "PhConnected": [.settings(.connected)], "PhSide": [.settings(.side)],
        "PhSetAllow": [.settings(.allowed)], "PhSetTalk": [.settings(.talking)], "PhSetNotify": [.settings(.notifications)], "PhSetPhone": [.settings(.phone)],
        "PhModel": [.agents(.mine)], "PhSpeech": [.settings(.speech)], "PhSpeechLang": [.settings(.speech)], "PhSpeechGet": [.settings(.speech)],
        "PhSpeechNo": [.settings(.speech)],
    ]
}
#endif
