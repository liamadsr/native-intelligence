import Supabase
import SwiftUI
import WebKit

/// The agent, as its orb: the website's own drawing (AgentOrb.html, built by
/// web/scripts/build-ios-orb.mjs), with no network access: every agent, and what it
/// is doing.
///
/// It has the color and the hat its person picked on the website or in the desktop app
/// (`agent_orb` on the account), and is white until they do. The account's copy here is as
/// new as the session: a new pick shows once the session refreshes.
///
/// From 28 points up it has eyes. Put a few words beside it: VoiceOver skips it.
struct iOSAgentOrb: View {
    /// The web's eight states (ni-orb.ts), by the same names.
    enum Status: String { case resting, working, listening, speaking, needs, done, failed, paused }

    let status: Status
    /// Of the drop itself. Its light reaches past this, over what is around it: the page is 1.6 times it (`PAD` in ni-orb.ts).
    let size: CGFloat
    /// A look that is being picked, instead of the one it has.
    var wearing: [String: String]?
    @ObservedObject private var account = SupabaseManager.shared
    @State private var lowPower = ProcessInfo.processInfo.isLowPowerModeEnabled

    var body: some View {
        Color.clear
            .frame(width: size, height: size)
            .overlay { OrbPage(status: status, look: look, saver: lowPower).frame(width: size * 1.6, height: size * 1.6) }
            // Posted on no particular thread.
            .onReceive(NotificationCenter.default.publisher(for: .NSProcessInfoPowerStateDidChange).receive(on: DispatchQueue.main)) { _ in
                lowPower = ProcessInfo.processInfo.isLowPowerModeEnabled
            }
            .allowsHitTesting(false)
            .accessibilityHidden(true)
    }

    /// Passed on as it is: the drawing takes only what it knows.
    private var look: [String: String] {
        if let wearing { return wearing }
        guard let saved = account.currentUser?.userMetadata["agent_orb"]?.objectValue else { return [:] }
        return saved.compactMapValues(\.stringValue)
    }
}

private struct OrbPage: UIViewRepresentable {
    let status: iOSAgentOrb.Status
    let look: [String: String]
    /// Low Power Mode: it draws half as often, at two pixels a point.
    let saver: Bool
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.colorScheme) private var colorScheme

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        let web = WKWebView(frame: .zero, configuration: config)
        web.isOpaque = false
        web.backgroundColor = .clear
        web.scrollView.backgroundColor = .clear
        web.scrollView.isScrollEnabled = false
        web.isAccessibilityElement = false
        web.navigationDelegate = context.coordinator
        context.coordinator.web = web
        Coordinator.load(web)
        return web
    }

    func updateUIView(_ web: WKWebView, context: Context) {
        context.coordinator.config = ["state": status.rawValue, "dark": colorScheme == .dark,
                                       "paused": scenePhase != .active, "reduceMotion": reduceMotion, "look": look, "saver": saver]
        context.coordinator.render()
    }

    static func dismantleUIView(_ web: WKWebView, coordinator: Coordinator) {
        web.stopLoading()
        web.navigationDelegate = nil
    }

    final class Coordinator: NSObject, WKNavigationDelegate {
        weak var web: WKWebView?
        var config: [String: Any] = [:]
        private var ready = false
        private var lastJSON: String?

        static func load(_ web: WKWebView) {
            let url = Bundle.main.url(forResource: "AgentOrb", withExtension: "html")
                ?? Bundle.main.url(forResource: "AgentOrb", withExtension: "html", subdirectory: "Resources")
            if let url, let html = try? String(contentsOf: url, encoding: .utf8) { web.loadHTMLString(html, baseURL: nil) }
        }

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { ready = true; render() }

        /// iOS ended the page's process (memory, or long in the background): load it again.
        func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
            ready = false
            lastJSON = nil
            Self.load(webView)
        }

        func render() {
            guard ready, let data = try? JSONSerialization.data(withJSONObject: config, options: [.sortedKeys]),
                  let json = String(data: data, encoding: .utf8), json != lastJSON else { return }
            lastJSON = json
            web?.evaluateJavaScript("window.setOrb(\(json))")
        }

        func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            decisionHandler(navigationAction.request.url?.scheme == "about" ? .allow : .cancel)
        }
    }
}
