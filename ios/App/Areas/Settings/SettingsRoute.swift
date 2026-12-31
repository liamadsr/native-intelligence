import SwiftUI

enum SettingsRoute: Hashable {
    case main
    case me
    case notifications
    case connected
    case phone
    /// Starting a talk with the Action button.
    case side
    case speech
    #if DEBUG
    /// Home's look in an empty space, on its own.
    case emptySpace
    #endif
}

struct SettingsPages: View {
    let route: SettingsRoute

    var body: some View {
        switch route {
        case .main: SettingsPage()
        case .notifications: SettingsPage(sheet: .interrupt)
        case .me: MePage()
        case .connected: ConnectedPage()
        case .phone: PhoneSettingsPage()
        case .side: SideButtonPage()
        case .speech: iOSSTTSettingsView()
        #if DEBUG
        case .emptySpace: NIPageFrame(leading: .menu, ask: NIAsk()) { EmptyView() } trailing: { EmptyView() } content: { ScrollView { EmptySpace() } }
        #endif
        }
    }
}
