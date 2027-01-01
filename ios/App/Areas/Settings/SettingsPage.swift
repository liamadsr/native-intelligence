import SwiftUI
import UIKit
import UserNotifications

/// Every setting is on one page, and this one only says which. No switches, no values.
struct SettingsPage: View {
    @ObservedObject private var account = SupabaseManager.shared
    @ObservedObject private var own = OwnAgent.shared
    @StateObject private var connected = KeptLoad { try await SettingsAPI.connections() }

    var body: some View {
        NIPage("Settings", refresh: { await load() }) {
            area(account.personName, "Your details, plan and workspace", .settings(.me)) { NIAvatar(name: account.personName, size: 48) }
                .padding(.bottom, 14)
            area(own.name, "Name, voice, look and AI model", .agents(.mine)) { iOSAgentOrb(status: .resting, size: 28) }
            area("What \(own.name) can do", "What goes ahead without asking", .settings(.allowed)) { NIIcon("shield-check", size: 24) }
            area("Talking and recording", "Side button, language", .settings(.talking)) { NIIcon("audio-lines", size: 24) }
            area("Notifications", "When to interrupt you, quiet hours", .settings(.notifications)) { NIIcon("bell", size: 24) }
            area("Connected apps", apps, .settings(.connected)) { NIIcon("plug", size: 24) }
            area("This iPhone", "Microphone, camera, app version", .settings(.phone)) { NIIcon("smartphone", size: 24) }
        }
        .task { await load() }
    }

    private var apps: String {
        connected.value.map { SettingsRules.summary($0.filter { $0.state != .unknown }.map(\.name)) } ?? "Mail, calendar and the rest"
    }

    private func load() async {
        async let name: Void = own.refresh()
        async let all: Void = connected.refresh()
        _ = await (name, all)
    }

    private func area(_ title: String, _ inside: String, _ page: AppRoute, @ViewBuilder icon: () -> some View) -> some View {
        Button { AppRouter.shared.open(page) } label: {
            NIRow(title: title, detail: Text(inside), minHeight: 72, lead: { icon().frame(width: 48) }) { NIChevron() }
        }
        .buttonStyle(.niPress)
    }
}

/// A setting that opens, with what it is now.
struct SettingRow: View {
    let title: String
    var value: String?
    let open: () -> Void

    var body: some View {
        Button(action: open) {
            NIRow(title: title, trail: { if let value { Text(value) } else { NIChevron() } })
        }
        .buttonStyle(.niPress)
    }
}

extension UNAuthorizationStatus {
    var isOn: Bool { [.authorized, .provisional, .ephemeral].contains(self) }
}

@MainActor
func openPhoneSettings() {
    if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
}

private struct SheetTitle: View {
    let text: String
    var body: some View { Text(text).font(.ni(20, .semibold)).padding(.bottom, 8).accessibilityAddTraits(.isHeader) }
}

/// The server keeps no choice between everything and some things: what is real is the iPhone's own switch.
struct InterruptSheet: View {
    @ObservedObject private var own = OwnAgent.shared
    @ObservedObject private var push = PushNotificationService.shared

    var body: some View {
        NISheet {
            SheetTitle(text: "When should \(own.name) interrupt?")
            NIRow(title: "Notifications", detail: Text(push.authorization.isOn ? "Messages and team chat reach you here" : "Nothing from here reaches this phone"),
                  trail: { Text(push.authorization.isOn ? "On" : "Off") })
            Text("You can’t pick what comes through yet. It is all or nothing, in your iPhone’s settings.")
                .ni(.small).foregroundStyle(NI.quiet).padding(.vertical, 14)
            if push.authorization == .notDetermined {
                Button("Allow notifications") { Task { await push.askIfUndecided() } }.buttonStyle(.niPrimary)
            } else {
                Button("Open iPhone Settings", action: openPhoneSettings).buttonStyle(.niPrimary)
            }
        }
    }
}

struct QuietSheet: View {
    @ObservedObject private var own = OwnAgent.shared
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NISheet {
            SheetTitle(text: "No calls or notes from \(own.name)")
            Text("Quiet hours aren’t in this app yet. Your iPhone can do it: in Settings, open Focus, pick Sleep or Do Not Disturb, and set the hours.")
                .ni(.body).foregroundStyle(NI.quiet).padding(.bottom, 16)
            Button("Close") { dismiss() }.buttonStyle(.niSecond)
        }
    }
}

struct SignOutSheet: View {
    @ObservedObject private var own = OwnAgent.shared
    @ObservedObject private var recording = iOSRecordingService.shared
    @Environment(\.dismiss) private var dismiss
    @State private var leaving = false

    var body: some View {
        NISheet {
            SheetTitle(text: "Sign out on this phone?")
            Text("\(own.name) keeps working. You just won’t hear about it here.").ni(.body).foregroundStyle(NI.quiet).padding(.bottom, 16)
            HStack(spacing: 8) {
                Button("Stay") { dismiss() }.buttonStyle(.niSecond)
                Button("Sign out") {
                    guard !recording.holdsWords else { return Toasts.shared.show("Finish the recording first, or throw it away.") }
                    leaving = true
                    AgentCall.shared.stop()
                    Task {
                        do { try await SupabaseManager.shared.signOut(); dismiss() } catch { Toasts.shared.show(AppAPI.words(error)) }
                        leaving = false
                    }
                }
                .buttonStyle(.niPrimary)
                .disabled(leaving)
            }
        }
    }
}
