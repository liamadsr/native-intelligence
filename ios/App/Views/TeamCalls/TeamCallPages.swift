import SwiftUI
import UIKit

extension View {
    /// Team calls over the app: the open call, a ring and what is said before joining (in their own
    /// window, above any sheet), and a short line when a call ended.
    func teamCallPages(_ calls: TeamCallCenter) -> some View {
        modifier(TeamCallPages(calls: calls))
    }
}

private struct TeamCallPages: ViewModifier {
    @ObservedObject var calls: TeamCallCenter

    private var showing: Bool { calls.inAppRing != nil || calls.confirming != nil || (calls.session != nil && calls.expanded) }

    func body(content: Content) -> some View {
        content
            .onChange(of: showing, initial: true) { _, showing in TeamCallWindow.shared.update(showing: showing) }
            .onChange(of: calls.endedLine) { _, line in
                guard let line else { return }
                Toasts.shared.show(line)
                calls.endedLine = nil
            }
    }
}

/// What the call window shows.
struct iOSTeamCallOverlay: View {
    @ObservedObject var center: TeamCallCenter

    var body: some View {
        ZStack {
            if let ring = center.inAppRing {
                iOSIncomingCallView(center: center, ring: ring)
            } else if let session = center.session, center.expanded {
                iOSTeamCallScreen(center: center, session: session)
            }
            if let call = center.confirming { iOSTeamCallTold(center: center, call: call) }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

/// The window the open call and an in-app ring live in: above the app's sheets, so a call answered
/// while the camera or the recorder is up still shows. Gone while there is nothing to show.
@MainActor
final class TeamCallWindow {
    static let shared = TeamCallWindow()
    private var window: UIWindow?

    func update(showing: Bool) {
        if showing {
            if window == nil {
                guard let scene = UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }).first(where: { $0.activationState != .unattached }) else { return }
                let w = UIWindow(windowScene: scene)
                w.windowLevel = .normal + 1
                let host = UIHostingController(rootView: iOSTeamCallOverlay(center: .shared))
                host.view.backgroundColor = .clear
                w.rootViewController = host
                window = w
            }
            window?.isHidden = false
            window?.makeKeyAndVisible()
        } else if let w = window {
            w.isHidden = true
            window = nil
            w.windowScene?.windows.first { $0 !== w && !$0.isHidden }?.makeKey()
        }
    }
}
