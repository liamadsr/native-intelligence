import SwiftUI
import UIKit
import UserNotifications

struct SettingsPage: View {
    enum Sheet: String, Identifiable { case interrupt, quiet, model, signOut, spaces; var id: String { rawValue } }

    @ObservedObject private var account = SupabaseManager.shared
    @ObservedObject private var workspace = WorkspaceService.shared
    @ObservedObject private var push = PushNotificationService.shared
    @ObservedObject private var own = OwnAgent.shared
    @ObservedObject private var models = ClaudeConfiguration.shared
    @AppStorage("selectedLanguage") private var language = "en"
    @StateObject private var connected = KeptLoad { try await SettingsAPI.connections() }
    @StateObject private var earned = KeptLoad { try await SettingsAPI.earned() }
    @State var sheet: Sheet?
    #if DEVELOPMENT
    @State private var environment: SupabaseConfig.Environment?
    #endif

    init(sheet: Sheet? = nil) { _sheet = State(initialValue: sheet) }

    var body: some View {
        NIPage("Settings", refresh: { await load() }) {
            Button { AppRouter.shared.open(.settings(.me)) } label: {
                NIRow(title: account.personName, detail: Text(MePage.email), lead: { NIAvatar(name: account.personName, size: 48) }) { NIChevron() }
            }
            .buttonStyle(.niPress)

            NIListHead("\(own.name) may, without asking")
            ForEach(earned.value?.allowed ?? []) { kind in
                Toggle(isOn: Binding(get: { true }, set: { _ in revoke(kind) })) {
                    NIRow(title: kind.label ?? "Something you allowed", detail: kind.level == "tell" ? Text("It tells you each time") : nil, line: false)
                }
                .toggleStyle(NISwitchStyle())
                .overlay(alignment: .bottom) { NI.line.frame(height: 1) }
            }
            if earned.value == nil, let problem = earned.problem { Text("What you allowed couldn’t be loaded. \(AppAPI.words(problem))").ni(.small).foregroundStyle(NI.quiet).padding(.vertical, 6) }
            Text("When you say “send it”, it goes to people you already write to, and you get a minute to undo. Someone new, or anything with money in it, always needs your press.")
                .ni(.small).foregroundStyle(NI.quiet).padding(.top, 10)

            NIListHead("Talking")
            row("Voice", AgentVoice.current?.name) { AppRouter.shared.open(.agents(.voice)) }
            row("Writing down speech", SpokenLanguage.name(language)) { AppRouter.shared.open(.settings(.speech)) }
            row("Side button", nil) { AppRouter.shared.open(.settings(.side)) }

            NIListHead("Tell me")
            row("When to interrupt", push.authorization.isOn ? "Notifications on" : "Notifications off") { sheet = .interrupt }
            row("Quiet hours", "In iPhone Settings") { sheet = .quiet }
            row("What this app may use", nil) { AppRouter.shared.open(.settings(.phone)) }

            NIListHead(own.name)
            row("Which AI model it uses", models.selectedModel.displayName) { sheet = .model }

            NIListHead("Connected")
            row(connected.value.map { SettingsRules.summary($0.filter { $0.state != .unknown }.map(\.name)) } ?? "What it can reach", nil) { AppRouter.shared.open(.settings(.connected)) }

            if workspace.workspaces.count > 1 {
                NIListHead("Space")
                row(workspace.activeWorkspace?.name ?? "Pick a space", "Change") { sheet = .spaces }
            }
            Button { sheet = .signOut } label: { NIRow(title: "Sign out") }.buttonStyle(.niPress)

            #if DEVELOPMENT
            NIListHead("Environment")
            ForEach([SupabaseConfig.Environment.development, .production], id: \.rawValue) { one in
                Button { if one != account.activeEnvironment { environment = one } } label: {
                    NIRow(title: one.description, detail: Text(one.projectURL), trail: {
                        if one == account.activeEnvironment { NIIcon("check", size: 20).foregroundStyle(NI.foreground) }
                    })
                }
                .buttonStyle(.niPress)
            }
            #endif
            Text(Self.version).ni(.small).foregroundStyle(NI.quiet).padding(.top, 14)
        }
        .task { await load() }
        .sheet(item: $sheet) { which in
            switch which {
            case .interrupt: InterruptSheet()
            case .quiet: QuietSheet()
            case .model: ModelSheet()
            case .signOut: SignOutSheet()
            case .spaces: SpacesSheet()
            }
        }
        #if DEVELOPMENT
        .confirmationDialog("Switch environment", isPresented: Binding(get: { environment != nil }, set: { if !$0 { environment = nil } }), presenting: environment) { one in
            Button("Switch and sign out", role: .destructive) {
                AgentCall.shared.stop()
                Task { await account.switchEnvironment(one) }
            }
        } message: { Text("Switch to \($0.description)? This signs you out.") }
        #endif
        #if DEBUG
        .task {
            switch PreviewServer.value("-previewPage") {
            case "PhQuiet": sheet = .quiet
            case "PhModel": sheet = .model
            case "PhSignOut": sheet = .signOut
            default: break
            }
        }
        #endif
    }

    private func load() async {
        async let name: Void = own.refresh()
        async let all: Void = connected.refresh()
        async let rules: Void = earned.refresh()
        _ = await (name, all, rules)
    }

    private func row(_ title: String, _ value: String?, _ open: @escaping () -> Void) -> some View {
        Button(action: open) {
            NIRow(title: title, trail: { if let value { Text(value) } else { NIChevron() } })
        }
        .buttonStyle(.niPress)
    }

    private func revoke(_ kind: EarnedKind) {
        Task {
            do {
                try await SettingsAPI.revoke(kind)
                Toasts.shared.show("It asks you first again.")
            } catch { Toasts.shared.show(AppAPI.words(error)) }
            await earned.refresh()
        }
    }

    static var version: String {
        let info = Bundle.main.infoDictionary
        return "Version \(info?["CFBundleShortVersionString"] as? String ?? "?") (\(info?["CFBundleVersion"] as? String ?? "?"))"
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
private struct InterruptSheet: View {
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

private struct QuietSheet: View {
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
