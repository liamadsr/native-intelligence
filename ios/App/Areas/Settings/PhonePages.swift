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

/// What the iPhone lets this app use. The switches themselves are in iPhone Settings.
struct PhoneSettingsPage: View {
    @ObservedObject private var push = PushNotificationService.shared
    @Environment(\.scenePhase) private var phase
    @State private var mic = AVAudioApplication.shared.recordPermission
    @State private var camera = AVCaptureDevice.authorizationStatus(for: .video)

    var body: some View {
        NIPage("Native Intelligence") {
            Text("Allow Native Intelligence to use").ni(.small).foregroundStyle(NI.quiet).padding(.top, 6).padding(.bottom, 4)
            row("mic", "Microphone", mic == .undetermined ? "Asks first" : mic == .granted ? "On" : "Off")
            row("camera", "Camera", camera == .notDetermined ? "Asks first" : camera == .authorized ? "On" : "Off")
            row("bell", "Notifications", push.authorization == .notDetermined ? "Asks first" : push.authorization.isOn ? "On" : "Off")
            Button { AppRouter.shared.open(.settings(.side)) } label: {
                NIRow(title: "Action button", lead: { NIIcon("circle-dot", size: 22) }) { NIChevron() }
            }
            .buttonStyle(.niPress)
            Button("Change these in iPhone Settings", action: openPhoneSettings).buttonStyle(.niSecond).padding(.top, 20)
        }
        // Coming back from iPhone Settings.
        .onChange(of: phase) { _, now in
            guard now == .active else { return }
            mic = AVAudioApplication.shared.recordPermission
            camera = AVCaptureDevice.authorizationStatus(for: .video)
        }
    }

    private func row(_ icon: String, _ name: String, _ value: String) -> some View {
        NIRow(title: name, lead: { NIIcon(icon, size: 22) }) { Text(value) }
    }
}
