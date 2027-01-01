import SwiftUI

enum SettingsRoute: Hashable {
    case main
    case me
    /// What the agent does without asking.
    case allowed
    /// Talking and recording.
    case talking
    case notifications
    case connected
    /// Adding an MCP server by its address.
    case newServer
    /// One MCP server and what it may do.
    case server(id: String, name: String)
    /// What this app may use on the phone, and its version.
    case phone
    /// Starting a talk with the Action button.
    case side
    case speech
}

struct SettingsPages: View {
    let route: SettingsRoute

    var body: some View {
        switch route {
        case .main: SettingsPage()
        case .allowed: AllowedPage()
        case .talking: TalkingPage()
        case .notifications: NotificationsPage()
        case .me: MePage()
        case .connected: ConnectedPage()
        case .newServer: NewServerPage()
        case .server(let id, let name): ServerPage(id: id, name: name)
        case .phone: PhoneSettingsPage()
        case .side: SideButtonPage()
        case .speech: iOSSTTSettingsView()
        }
    }
}
