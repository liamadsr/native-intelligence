import SwiftUI
import WebKit

/// What a message says. Plain words in the app's own type; a message with its own layout in a page
/// that can run nothing and fetches nothing until the person asks for its pictures.
struct MailBody: View {
    let html: String?
    let text: String?
    @State private var pictures = false
    @State private var showsQuoted = false
    @State private var height: CGFloat = 40

    var body: some View {
        if let html, !html.isEmpty, MailRules.needsLayout(html) || (text ?? "").isEmpty {
            let paper = MailRules.isDesigned(html)
            VStack(alignment: .leading, spacing: 10) {
                if !pictures, MailRules.hasRemotePictures(html) {
                    Button("Show pictures") { pictures = true }.buttonStyle(.niSmall())
                }
                MailWeb(page: MailRules.page(html, pictures: pictures, paper: paper), height: $height)
                    .frame(height: height)
                    .padding(paper ? 12 : 0)
                    .background { if paper { Color.white } }
                    .clipShape(RoundedRectangle(cornerRadius: paper ? 16 : 0, style: .continuous))
            }
        } else {
            let parts = MailRules.parted(text ?? "")
            VStack(alignment: .leading, spacing: 10) {
                Text(Self.linked(parts.words.isEmpty ? "This email has no words in it." : parts.words)).ni(.lead)
                    .tint(NI.selectedInk).textSelection(.enabled)
                if let quoted = parts.quoted {
                    Button(showsQuoted ? "Hide the older part" : "Show the older part") { showsQuoted.toggle() }.buttonStyle(.niSmall())
                    if showsQuoted { Text(Self.linked(quoted)).ni(.sub).foregroundStyle(NI.quiet).tint(NI.selectedInk).textSelection(.enabled) }
                }
            }
        }
    }

    /// The text with its web and mail addresses as links.
    static func linked(_ text: String) -> AttributedString {
        var out = AttributedString(text)
        guard let detector = try? NSDataDetector(types: NSTextCheckingResult.CheckingType.link.rawValue) else { return out }
        for match in detector.matches(in: text, range: NSRange(text.startIndex..., in: text)) {
            guard let url = match.url, ["http", "https", "mailto"].contains(url.scheme?.lowercased() ?? ""), let range = Range(match.range, in: text),
                  let from = AttributedString.Index(range.lowerBound, within: out), let to = AttributedString.Index(range.upperBound, within: out) else { continue }
            out[from..<to].link = url
        }
        return out
    }
}

private struct MailWeb: UIViewRepresentable {
    let page: String
    @Binding var height: CGFloat

    func makeCoordinator() -> Coordinator { Coordinator(height: $height) }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.defaultWebpagePreferences.allowsContentJavaScript = false
        config.preferences.javaScriptCanOpenWindowsAutomatically = false
        config.dataDetectorTypes = []
        let web = WKWebView(frame: .zero, configuration: config)
        web.navigationDelegate = context.coordinator
        web.isOpaque = false
        web.backgroundColor = .clear
        web.scrollView.backgroundColor = .clear
        web.scrollView.isScrollEnabled = false
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.allowsLinkPreview = false
        return web
    }

    func updateUIView(_ web: WKWebView, context: Context) {
        guard context.coordinator.shown != page else { return }
        context.coordinator.shown = page
        web.loadHTMLString(page, baseURL: nil)
    }

    static func dismantleUIView(_ web: WKWebView, coordinator: Coordinator) {
        web.navigationDelegate = nil
        web.stopLoading()
    }

    final class Coordinator: NSObject, WKNavigationDelegate {
        var shown: String?
        private let height: Binding<CGFloat>
        init(height: Binding<CGFloat>) { self.height = height }

        /// Only the message itself loads here; a pressed link opens outside, and nothing else goes anywhere.
        func webView(_ web: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
            guard let url = action.request.url else { return .cancel }
            if action.navigationType == .linkActivated {
                if ["http", "https", "mailto", "tel"].contains(url.scheme?.lowercased() ?? "") { await UIApplication.shared.open(url) }
                return .cancel
            }
            return url.absoluteString == "about:blank" ? .allow : .cancel
        }

        func webView(_ web: WKWebView, didFinish navigation: WKNavigation!) {
            // The app's own measuring, not the message's code. A newsletter wider than the phone is made to fit.
            let measure = """
            (() => { const page = document.getElementById('ni'); if (!page) return 0; const wide = page.scrollWidth, room = document.documentElement.clientWidth;
            if (room > 0 && wide > room + 1) page.style.zoom = room / wide; return page.getBoundingClientRect().height })()
            """
            web.evaluateJavaScript(measure) { [height] value, _ in
                guard let tall = (value as? NSNumber)?.doubleValue, tall > 0 else { return }
                height.wrappedValue = min(ceil(tall) + 2, 20_000)
            }
        }
    }
}
