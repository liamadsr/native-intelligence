import SwiftUI

/// Whether anything reaches this phone. The server keeps no finer choice, so this page offers none.
struct NotificationsPage: View {
    @ObservedObject private var push = PushNotificationService.shared

    var body: some View {
        NIPage("Notifications") {
            NIGroup("In iPhone Settings") {
                Button {
                    if push.authorization == .notDetermined { Task { await push.askIfUndecided() } } else { openPhoneSettings() }
                } label: {
                    NIGroupRow(title: "Notifications", value: push.authorization == .notDetermined ? "Asks first" : push.authorization.isOn ? "On" : "Off")
                }
                .buttonStyle(.niPress)
            }
            Text("For quiet hours, use Focus in your iPhone’s settings.").ni(.small).foregroundStyle(NI.quiet).padding(.horizontal, 16).padding(.top, 12)
        }
    }
}
