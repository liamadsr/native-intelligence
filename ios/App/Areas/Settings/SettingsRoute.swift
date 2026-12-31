import SwiftUI

enum SettingsRoute: Hashable {
    case main
    case me
    case notifications
    case connected
    case phone
}

struct SettingsPages: View {
    let route: SettingsRoute

    var body: some View {
        NIPage("Settings") { NIEmpty(title: "This page isn’t built yet.") }
    }
}
