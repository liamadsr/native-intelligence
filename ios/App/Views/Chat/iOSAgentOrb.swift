import SwiftUI
import WebKit

/// The agent, as its orb: the website's own drawing (AgentOrb.html, built by
/// web/scripts/build-ios-orb.mjs), with no network access. The face of an agent
/// that has none of its own, and what shows it at work on a reply.
///
/// From 28 points up it has eyes. Put a few words beside it: VoiceOver skips it.
struct iOSAgentOrb: View {
    /// The web's eight states (ni-orb.ts), by the same names.
    enum Status: String { case resting, working, listening, speaking, needs, done, failed, paused }

    let status: Status
    /// Of the drop itself. Its light reaches past this, over what is around it.
    let size: CGFloat

    var body: some View {
        Color.clear
            .frame(width: size, height: size)
            .overlay { OrbPage(status: status).frame(width: size * 1.5, height: size * 1.5) }
            .allowsHitTesting(false)
            .accessibilityHidden(true)
    }
}

private struct OrbPage: UIViewRepresentable {
    let status: iOSAgentOrb.Status
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.colorScheme) private var colorScheme

    func makeCoordinator() -> iOSAgentAvatar.Coordinator { .init(page: "AgentOrb", call: "setOrb") }

    func makeUIView(context: Context) -> WKWebView {
        let web = iOSAgentAvatar.makeWebView()
        web.navigationDelegate = context.coordinator
        context.coordinator.web = web
        iOSAgentAvatar.load(web, page: "AgentOrb")
        return web
    }

    func updateUIView(_ web: WKWebView, context: Context) {
        context.coordinator.config = ["state": status.rawValue, "dark": colorScheme == .dark,
                                       "paused": scenePhase != .active, "reduceMotion": reduceMotion]
        context.coordinator.render()
    }

    static func dismantleUIView(_ web: WKWebView, coordinator: iOSAgentAvatar.Coordinator) {
        web.stopLoading()
        web.navigationDelegate = nil
    }
}
