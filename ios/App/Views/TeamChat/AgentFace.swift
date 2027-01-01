import Supabase
import SwiftUI
import WebKit

/// The agent's face beside its messages: a still picture of the orb. The orb itself is a web page, and a
/// conversation can hold hundreds of them.
struct AgentFace: View {
    let size: CGFloat
    @ObservedObject private var faces = AgentFaces.shared
    @ObservedObject private var account = SupabaseManager.shared
    @Environment(\.colorScheme) private var scheme

    private var look: [String: String] { account.currentUser?.userMetadata["agent_orb"]?.objectValue?.compactMapValues(\.stringValue) ?? [:] }

    var body: some View {
        let key = AgentFaces.Key(look: look, dark: scheme == .dark)
        Color.clear.frame(width: size, height: size)
            .overlay {
                if let picture = faces.pictures[key] { Image(uiImage: picture).resizable().frame(width: size * 1.6, height: size * 1.6) }
                else { Circle().fill(NI.tintActive) }
            }
            .task(id: key) { await faces.draw(key) }
            .accessibilityHidden(true)
    }
}

@MainActor
final class AgentFaces: NSObject, ObservableObject, WKNavigationDelegate {
    struct Key: Hashable {
        let look: [String: String]
        let dark: Bool
        var status = iOSAgentOrb.Status.resting
        /// Of the orb, in points.
        var size: CGFloat = 40
    }
    static let shared = AgentFaces()

    @Published private(set) var pictures: [Key: UIImage] = [:]
    private var drawing: Set<Key> = []
    private var loaded: [ObjectIdentifier: CheckedContinuation<Void, Never>] = [:]

    func draw(_ key: Key) async {
        guard pictures[key] == nil, !drawing.contains(key),
              let window = UIApplication.shared.connectedScenes.compactMap({ ($0 as? UIWindowScene)?.keyWindow }).first,
              let url = Bundle.main.url(forResource: "AgentOrb", withExtension: "html") ?? Bundle.main.url(forResource: "AgentOrb", withExtension: "html", subdirectory: "Resources"),
              let html = try? String(contentsOf: url, encoding: .utf8) else { return }
        drawing.insert(key)
        defer { drawing.remove(key) }

        // The drawing keeps room for its light: 1.6 times the orb.
        let side = key.size * 1.6
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        let web = WKWebView(frame: CGRect(x: 0, y: window.bounds.midY, width: side, height: side), configuration: config)
        web.isOpaque = false
        web.backgroundColor = .clear
        web.scrollView.backgroundColor = .clear
        // At the window's top, the safe area would push the drawing out of its own frame.
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.isUserInteractionEnabled = false
        web.accessibilityElementsHidden = true
        web.navigationDelegate = self
        // Behind the app: a page outside a window never draws.
        window.insertSubview(web, at: 0)
        defer { web.removeFromSuperview() }

        await withCheckedContinuation { done in
            loaded[ObjectIdentifier(web)] = done
            web.loadHTMLString(html, baseURL: nil)
        }
        let state: [String: Any] = ["state": key.status.rawValue, "dark": key.dark, "paused": false, "reduceMotion": true, "look": key.look, "saver": false]
        guard let data = try? JSONSerialization.data(withJSONObject: state), let json = String(data: data, encoding: .utf8) else { return }
        _ = try? await web.evaluateJavaScript("window.setOrb(\(json)); true")
        // A busy page can miss its first picture.
        for _ in 0..<4 where pictures[key] == nil {
            try? await Task.sleep(for: .milliseconds(400))
            if let picture = try? await web.takeSnapshot(configuration: nil) { pictures[key] = picture }
        }
    }

    private func done(_ web: WKWebView) { loaded.removeValue(forKey: ObjectIdentifier(web))?.resume() }
    func webView(_ web: WKWebView, didFinish navigation: WKNavigation!) { done(web) }
    func webView(_ web: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { done(web) }
    func webViewWebContentProcessDidTerminate(_ web: WKWebView) { done(web) }
}
