import AVFoundation
import SwiftUI

/// How the Action button starts a talk.
struct SideButtonPage: View {
    @ObservedObject private var own = OwnAgent.shared

    var body: some View {
        NIPage(leading: .back) { EmptyView() } trailing: { EmptyView() } content: {
            phone.frame(maxWidth: .infinity).padding(.top, 20).padding(.bottom, 26)
            PageHeading(title: "Press the side button and talk", detail: "On iPhones with an Action button.").padding(.bottom, 14)
            StepLine(text: "Open Settings on your iPhone") { NIIcon("settings", size: 20) }
            StepLine(text: "Press Action Button, and swipe to Shortcut") { NIIcon("circle-dot", size: 20) }
            StepLine(text: "Pick Talk with your agent") { NIIcon("audio-lines", size: 20) }
        }
        .safeAreaInset(edge: .bottom, spacing: 0) {
            Button("Open Settings", action: openPhoneSettings).buttonStyle(.niPrimary)
                .padding(.horizontal, 14).padding(.vertical, 8).background(NI.background)
        }
    }

    private var phone: some View {
        UnevenRoundedRectangle(topLeadingRadius: 34, topTrailingRadius: 34, style: .continuous)
            .strokeBorder(NI.foreground, lineWidth: 6)
            .frame(width: 150, height: 216)
            .frame(height: 210, alignment: .top)
            .clipped()
            .overlay(alignment: .topLeading) {
                RoundedRectangle(cornerRadius: 3).fill(NI.agent).frame(width: 6, height: 38).offset(x: -7, y: 60)
            }
            .overlay { iOSAgentOrb(status: .listening, size: 56) }
            .accessibilityHidden(true)
    }
}

/// This iPhone: what it lets the app use (the switches themselves are in iPhone Settings), and the app's version.
struct PhoneSettingsPage: View {
    @Environment(\.scenePhase) private var phase
    @State private var mic = AVAudioApplication.shared.recordPermission
    @State private var camera = AVCaptureDevice.authorizationStatus(for: .video)
    #if DEVELOPMENT
    @ObservedObject private var account = SupabaseManager.shared
    @State private var environment: SupabaseConfig.Environment?
    #endif

    var body: some View {
        NIPage("This iPhone") {
            NIListHead("What this app may use").firstOnPage()
            row("mic", "Microphone", mic == .undetermined ? "Asks first" : mic == .granted ? "On" : "Off")
            row("camera", "Camera", camera == .notDetermined ? "Asks first" : camera == .authorized ? "On" : "Off")
            Button("Change these in iPhone Settings", action: openPhoneSettings).buttonStyle(.niSecond).padding(.top, 18)
            NIListHead("About the app")
            NIRow(title: "Version", trail: { Text(Self.version) })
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
        }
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
    }

    private func row(_ icon: String, _ name: String, _ value: String) -> some View {
        NIRow(title: name, lead: { NIIcon(icon, size: 22) }) { Text(value) }
    }

    static var version: String {
        let info = Bundle.main.infoDictionary
        return "\(info?["CFBundleShortVersionString"] as? String ?? "?") (\(info?["CFBundleVersion"] as? String ?? "?"))"
    }
}
