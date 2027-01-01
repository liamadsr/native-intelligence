import SwiftUI

/// When the agent may interrupt. The server keeps no choice yet: the sheets say what the iPhone can do.
struct NotificationsPage: View {
    enum Sheet: String, Identifiable { case interrupt, quiet; var id: String { rawValue } }

    @ObservedObject private var push = PushNotificationService.shared
    @State private var sheet: Sheet?

    var body: some View {
        NIPage("Notifications") {
            SettingRow(title: "When to interrupt", value: "All or nothing") { sheet = .interrupt }
            SettingRow(title: "Quiet hours", value: "In iPhone Settings") { sheet = .quiet }
            SettingRow(title: "Notifications on this iPhone", value: push.authorization == .notDetermined ? "Asks first" : push.authorization.isOn ? "On" : "Off") {
                if push.authorization == .notDetermined { Task { await push.askIfUndecided() } } else { openPhoneSettings() }
            }
        }
        .sheet(item: $sheet) { which in
            switch which {
            case .interrupt: InterruptSheet()
            case .quiet: QuietSheet()
            }
        }
        #if DEBUG
        .task {
            switch PreviewServer.value("-previewPage") {
            case "PhNotify": sheet = .interrupt
            case "PhQuiet": sheet = .quiet
            default: break
            }
        }
        #endif
    }
}
