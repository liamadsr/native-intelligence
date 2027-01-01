import AVFoundation
import Supabase
import SwiftUI
import UIKit
import UserNotifications

/// Every setting is on one page, and this one says which, in groups, with what each is now.
struct SettingsPage: View {
    @ObservedObject private var account = SupabaseManager.shared
    @ObservedObject private var own = OwnAgent.shared
    @ObservedObject private var models = ClaudeConfiguration.shared
    @ObservedObject private var push = PushNotificationService.shared
    @ObservedObject private var workspace = WorkspaceService.shared
    @AppStorage("selectedLanguage") private var language = "en"
    @StateObject private var connected = KeptLoad { try await SettingsAPI.connections() }
    @StateObject private var notes = KeptLoad { try await AgentsAPI.remembered() }
    @StateObject private var plan = KeptLoad { try await SettingsAPI.billing() }
    @Environment(\.scenePhase) private var phase
    @State private var mic = AVAudioApplication.shared.recordPermission
    @State private var camera = AVCaptureDevice.authorizationStatus(for: .video)
    @State private var asked = ""
    @State private var switching = false
    #if DEVELOPMENT
    @State private var environment: SupabaseConfig.Environment?
    #endif

    private struct Line: Identifiable {
        let icon: String, title: String
        var detail: String?, value: String?
        /// What is on the page behind it, for the search.
        var words = ""
        /// Nil for what can only be read here.
        var open: (() -> Void)?
        var id: String { title }
    }

    private var groups: [(title: String, lines: [Line])] {
        func to(_ route: AppRoute) -> () -> Void { { AppRouter.shared.open(route) } }
        var all: [(String, [Line])] = [
            ("You", [Line(icon: "user", title: "Profile", value: MePage.email, words: "you name email sign out log out account", open: to(.settings(.me)))]),
            (own.name, [
                Line(icon: "bot", title: "Name and model", value: models.selectedModel.displayName, words: "voice color hat look ai agent", open: to(.agents(.name))),
                Line(icon: "shield-check", title: "What \(own.name) can do", words: "send pay approve without asking allowed money", open: to(.settings(.allowed))),
                Line(icon: "notebook-pen", title: "Memory", value: notes.value.map { "\($0.count)" }, words: "notes remembers forget", open: to(.agents(.knows))),
            ]),
            ("Connected apps", [Line(icon: "plug", title: "Connectors", detail: "Apps and MCP servers", value: connected.value.map { "\($0.filter { $0.state != .unknown }.count)" },
                                     words: "google stripe slack notion microsoft mail calendar plugin add custom connect disconnect", open: to(.settings(.connected)))]),
            ("Talking and recording", [Line(icon: "mic", title: "Recording", value: SpokenLanguage.name(language), words: "speech language writing down meeting", open: to(.settings(.speech)))]),
            ("This iPhone", [
                Line(icon: "bell", title: "Notifications", value: push.authorization == .notDetermined ? "Asks first" : push.authorization.isOn ? "On" : "Off", words: "quiet hours interrupt focus", open: to(.settings(.notifications))),
                Line(icon: "audio-lines", title: "Talking", words: "side action button voice", open: to(.settings(.talking))),
                Line(icon: "camera", title: "Microphone and camera", value: devices, words: "permission allow photos", open: to(.settings(.phone))),
            ]),
        ]
        var space: [Line] = []
        if let name = spaceName { space.append(Line(icon: "building-2", title: "General", value: name, words: "workspace switch space") { switching = true }) }
        space.append(Line(icon: "credit-card", title: "Billing", detail: "Change it on your computer", value: plan.value?.name, words: "plan pay price"))
        all.append(("Workspace", space))
        let words = asked.lowercased().split(separator: " ")
        guard !words.isEmpty else { return all }
        return all.compactMap { title, lines in
            let found = lines.filter { line in
                let text = [title, line.title, line.detail ?? "", line.words].joined(separator: " ").lowercased()
                return words.allSatisfy { text.contains($0) }
            }
            return found.isEmpty ? nil : (title, found)
        }
    }

    private var devices: String {
        let states = [mic == .undetermined ? nil : mic == .granted, camera == .notDetermined ? nil : camera == .authorized]
        if states.allSatisfy({ $0 == nil }) { return "Asks first" }
        if states.contains(false) { return states.contains(true) ? "One is off" : "Off" }
        return "On"
    }

    /// Only where there is another one to go to.
    private var spaceName: String? {
        #if DEBUG
        if PreviewServer.on { return "Fernhill Flower Shop" }
        #endif
        return workspace.workspaces.count > 1 ? workspace.activeWorkspace?.name ?? "Pick a workspace" : nil
    }

    var body: some View {
        NIPage("Settings", refresh: { await load() }) {
            HStack(spacing: 9) {
                NIIcon("search", size: 18).foregroundStyle(NI.quiet)
                TextField("", text: $asked, prompt: Text("Search settings").foregroundStyle(NI.quiet))
                    .font(.ni(16)).foregroundStyle(NI.foreground).autocorrectionDisabled().submitLabel(.search)
                    .accessibilityLabel("Search settings")
                if !asked.isEmpty {
                    Button { asked = "" } label: { NIIcon("x", size: 17).frame(width: 44, height: 44) }.buttonStyle(.niPress).foregroundStyle(NI.quiet).accessibilityLabel("Clear")
                        .padding(.trailing, -14)
                }
            }
            .padding(.horizontal, 16)
            .frame(minHeight: 46)
            .background(NI.muted, in: Capsule())
            .padding(.top, 4)
            let groups = groups
            ForEach(groups, id: \.title) { group in
                NIGroup(group.title, inset: 37) {
                    ForEach(group.lines) { line in
                        if let open = line.open { Button(action: open) { row(line) }.buttonStyle(.niPress) } else { row(line) }
                    }
                }
            }
            if groups.isEmpty { NIEmpty(title: "No setting like that.") }
            else if asked.isEmpty {
                Text("Native Intelligence \(Self.version)").ni(.small).foregroundStyle(NI.quiet).frame(maxWidth: .infinity).padding(.top, 22).padding(.bottom, 8)
                #if DEVELOPMENT
                NIGroup("Environment") {
                    ForEach([SupabaseConfig.Environment.development, .production], id: \.rawValue) { one in
                        Button { if one != account.activeEnvironment { environment = one } } label: {
                            HStack {
                                NIGroupRow(title: one.description, opens: false)
                                if one == account.activeEnvironment { NIIcon("check", size: 20).foregroundStyle(NI.foreground) }
                            }
                        }
                        .buttonStyle(.niPress)
                    }
                }
                #endif
            }
        }
        .task { await load() }
        .sheet(isPresented: $switching) { SpacesSheet() }
        // Coming back from iPhone Settings.
        .onChange(of: phase) { _, now in
            guard now == .active else { return }
            mic = AVAudioApplication.shared.recordPermission
            camera = AVCaptureDevice.authorizationStatus(for: .video)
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
            if PreviewServer.value("-previewPage") == "PhSpacesMe" { switching = true }
            asked = PreviewServer.value("-previewSearch") ?? ""
        }
        #endif
    }

    private func row(_ line: Line) -> some View {
        HStack(spacing: 13) {
            if line.title == "Profile" {
                NIAvatar(name: account.personName, size: 28).frame(width: 28).accessibilityHidden(true)
                NIGroupRow(title: line.title, value: line.value)
            } else { NIGroupRow(icon: line.icon, title: line.title, detail: line.detail, value: line.value, opens: line.open != nil) }
        }
    }

    private func load() async {
        async let name: Void = own.refresh()
        async let all: Void = connected.refresh()
        async let known: Void = notes.refresh()
        async let paid: Void = plan.refresh()
        _ = await (name, all, known, paid)
    }

    static var version: String {
        let info = Bundle.main.infoDictionary
        return "\(info?["CFBundleShortVersionString"] as? String ?? "?") (\(info?["CFBundleVersion"] as? String ?? "?"))"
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
