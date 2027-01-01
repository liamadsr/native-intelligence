import SwiftUI
import WebKit

/// The live picture of the agent's browser: one web view that goes from the small window to the full
/// page and back, so the picture never starts over. It holds our own small page and nothing else: it
/// keeps nothing, goes nowhere, and takes no touches itself.
@MainActor
final class BrowserScreen: NSObject, WKNavigationDelegate, WKScriptMessageHandler {
    enum Word { case live, closed(Int), noViewer }

    let web: WKWebView
    var said: ((Word) -> Void)?

    /// Each connection has its own number, so a late word of an earlier one counts for nothing.
    private var run = 0
    private var ticket: BrowserTicket?
    /// The page that is wanted now, and how many of our own loads have not begun yet.
    private var page: WKNavigation?
    private var due = 0
    private var fills = false, middle = false

    override init() {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.preferences.javaScriptCanOpenWindowsAutomatically = false
        config.dataDetectorTypes = []
        web = WKWebView(frame: CGRect(x: 0, y: 0, width: 188, height: 118), configuration: config)
        super.init()
        config.userContentController.add(Ear(self), name: "browser")
        web.navigationDelegate = self
        web.isOpaque = false
        web.backgroundColor = .clear
        web.scrollView.backgroundColor = .clear
        web.scrollView.isScrollEnabled = false
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.allowsLinkPreview = false
        web.isUserInteractionEnabled = false
        web.isAccessibilityElement = false
        web.accessibilityElementsHidden = true
    }

    /// Holds the screen without keeping it alive.
    private final class Ear: NSObject, WKScriptMessageHandler {
        weak var screen: BrowserScreen?
        init(_ screen: BrowserScreen) { self.screen = screen }
        func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
            screen?.userContentController(controller, didReceive: message)
        }
    }

    // MARK: - Coming and going

    func open(_ ticket: BrowserTicket) {
        run += 1
        self.ticket = ticket
        let page = BrowserScreenPage.html(app: EveChatAPI.shared.baseURL, origin: ticket.origin, nonce: UUID().uuidString, script: Self.script, style: Self.style)
        load(page, base: EveChatAPI.shared.baseURL)
    }

    func close() {
        run += 1
        ticket = nil
        load("", base: nil)
    }

    private func load(_ html: String, base: URL?) {
        due += 1
        page = web.loadHTMLString(html, baseURL: base)
    }

    func webView(_ web: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
        let to = action.request.url?.absoluteString ?? "", home = EveChatAPI.shared.baseURL.absoluteString
        guard due > 0, action.targetFrame?.isMainFrame == true, action.navigationType == .other,
              to == "about:blank" || to == home || to == home + "/" else { return .cancel }
        due -= 1
        return .allow
    }

    func webView(_ web: WKWebView, didFinish navigation: WKNavigation!) {
        // A page that another one took the place of may still finish: the pass is not for it.
        guard navigation === page, let ticket else { return }
        self.ticket = nil
        fill(fills, middle: middle)
        // The pass goes in as a value, never as part of the page or an address.
        call("start(run, url, pass)", ["run": run, "url": ticket.viewer.absoluteString, "pass": ticket.token])
    }

    func webView(_ web: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { lost(navigation) }
    func webView(_ web: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { lost(navigation) }
    func webViewWebContentProcessDidTerminate(_ web: WKWebView) { lost(page) }

    private func lost(_ navigation: WKNavigation?) {
        guard navigation === page else { return }
        said?(.closed(0))
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, let body = message.body as? [String: Any], body["run"] as? Int == run else { return }
        switch body["what"] as? String {
        case "live": said?(.live)
        case "closed": said?(.closed(body["code"] as? Int ?? 0))
        case "viewer": said?(.noViewer)
        default: break
        }
    }

    // MARK: - The person's hands

    /// Fills the height, with the rest to the side, so a page can be read and pressed. Where somebody
    /// signs in the words are in the middle, so it starts there.
    func fill(_ on: Bool, middle: Bool) {
        fills = on
        self.middle = middle
        call("fill(on, middle)", ["on": on, "middle": middle])
    }
    func tap(_ at: CGPoint) { call("tap(x, y)", ["x": at.x, "y": at.y]) }
    func scroll(_ at: CGPoint, by y: CGFloat) { call("scroll(x, y, by)", ["x": at.x, "y": at.y, "by": y]) }
    func slide(by x: CGFloat) { call("slide(by)", ["by": x]) }
    func type(_ keys: [UInt32]) { if !keys.isEmpty { call("type(keys)", ["keys": keys.map(Int.init)]) } }

    private func call(_ line: String, _ values: [String: Any]) {
        web.callAsyncJavaScript("if (window.screenOf) await screenOf." + line, arguments: values, in: nil, in: .page) { _ in }
    }

    #if DEBUG
    /// A made-up page in the picture's place.
    func showPreview(_ html: String) { load(html, base: nil) }
    #endif

    private static let style = """
    html,body{margin:0;height:100%;overflow:hidden;background:transparent;-webkit-user-select:none;-webkit-touch-callout:none}
    #screen{position:absolute;left:0;top:0;will-change:transform}
    """

    private static let script = """
    (() => {
      const box = document.getElementById('screen');
      let rfb = null, filling = false, middle = true, x = 0, most = 0, rest = 0;
      const canvas = () => box.querySelector('canvas');
      const lay = () => {
        const W = innerWidth, H = innerHeight, c = canvas();
        const shape = c && c.width > 1 && c.height > 1 ? c.width / c.height : 1.6;
        let w = Math.min(W, H * shape);
        if (filling) w = Math.max(W, H * shape);
        box.style.width = w + 'px';
        box.style.height = w / shape + 'px';
        most = Math.max(0, w - W);
        if (!filling || middle) x = (W - w) / 2; else x = Math.min(0, Math.max(-most, x));
        box.style.transform = 'translateX(' + x + 'px)';
      };
      addEventListener('resize', lay);
      const mouse = (kind, px, py, buttons) => new MouseEvent(kind, { clientX: px, clientY: py, button: 0, buttons, bubbles: true, cancelable: true, view: window });
      const inside = (px, py) => { const c = canvas(); if (!c) return null; const r = c.getBoundingClientRect(); return px >= r.left && px < r.right && py >= r.top && py < r.bottom ? c : null; };
      window.screenOf = {
        async start(run, url, pass) {
          const say = (what, code) => webkit.messageHandlers.browser.postMessage({ run, what, code: code || 0 });
          let RFB;
          try { RFB = (await import(LIBRARY)).default; } catch { say('viewer'); return; }
          const socket = new WebSocket(url);
          let ended = false;
          const end = code => { if (!ended) { ended = true; rfb = null; say('closed', code); } };
          // Kept beside the viewer's own listeners: only this one knows why it closed.
          socket.addEventListener('close', event => end(event.code));
          socket.onopen = () => socket.send(pass);
          socket.onmessage = event => {
            if (typeof event.data !== 'string') return;
            let answer = {};
            try { answer = JSON.parse(event.data); } catch {}
            if (!answer.ok) return;
            rfb = new RFB(box, socket, { shared: true });
            rfb.background = 'transparent';
            rfb.scaleViewport = true;
            rfb.resizeSession = false;
            rfb.focusOnClick = false;
            rfb.viewOnly = !answer.control;
            rfb.addEventListener('connect', () => { lay(); say('live'); });
            rfb.addEventListener('disconnect', () => setTimeout(() => end(0), 50));
            socket.send('go');
          };
        },
        fill(on, centre) { if (on !== filling) { filling = on; middle = centre; x = 0; } lay(); },
        slide(by) { if (filling) { middle = false; x += by; lay(); } },
        tap(px, py) {
          const c = inside(px, py);
          if (!c) return;
          c.dispatchEvent(mouse('mousemove', px, py, 0));
          c.dispatchEvent(mouse('mousedown', px, py, 1));
          // The viewer holds the mouse from the press on, and lets go where the window hears it.
          window.dispatchEvent(mouse('mouseup', px, py, 0));
        },
        scroll(px, py, by) {
          const c = inside(px, py);
          if (!c) return;
          // The far browser scrolls in steps: one for every bit the finger went.
          rest += by;
          while (Math.abs(rest) >= 22) {
            const way = Math.sign(rest);
            rest -= way * 22;
            c.dispatchEvent(new WheelEvent('wheel', { clientX: px, clientY: py, deltaY: -way * 60, bubbles: true, cancelable: true }));
          }
        },
        type(keys) { for (const key of keys) if (rfb) rfb.sendKey(key, null); },
      };
      lay();
    })();
    """
}

/// Where the one picture is drawn now.
struct BrowserPicture: UIViewRepresentable {
    let screen: BrowserScreen
    /// Whether this is the place that has it.
    let here: Bool

    func makeUIView(context: Context) -> UIView {
        let box = UIView()
        box.clipsToBounds = true
        return box
    }

    func updateUIView(_ box: UIView, context: Context) {
        guard here, screen.web.superview !== box else { return }
        screen.web.frame = box.bounds
        screen.web.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        box.addSubview(screen.web)
    }
}

/// The phone's keyboard for the far browser. What is typed is sent on key by key and kept nowhere:
/// as in a password field, the phone learns nothing from it.
struct BrowserKeyboard: UIViewRepresentable {
    @Binding var up: Bool
    let type: ([UInt32]) -> Void

    func makeUIView(context: Context) -> Field { Field() }

    func updateUIView(_ field: Field, context: Context) {
        field.type = type
        field.gone = { if up { up = false } }
        if up, !field.isFirstResponder { DispatchQueue.main.async { if !field.becomeFirstResponder() { up = false } } }
        else if !up, field.isFirstResponder { DispatchQueue.main.async { _ = field.resignFirstResponder() } }
    }

    static func dismantleUIView(_ field: Field, coordinator: ()) { field.gone = nil; _ = field.resignFirstResponder() }

    final class Field: UIView, UIKeyInput {
        var type: (([UInt32]) -> Void)?
        var gone: (() -> Void)?

        override var canBecomeFirstResponder: Bool { true }
        override func resignFirstResponder() -> Bool {
            let did = super.resignFirstResponder()
            if did { DispatchQueue.main.async { [weak self] in self?.gone?() } }
            return did
        }
        var hasText: Bool { true }
        func insertText(_ text: String) { type?(BrowserKeys.codes(text)) }
        func deleteBackward() { type?([BrowserKeys.delete]) }

        var autocorrectionType: UITextAutocorrectionType { get { .no } set {} }
        var autocapitalizationType: UITextAutocapitalizationType { get { .none } set {} }
        var spellCheckingType: UITextSpellCheckingType { get { .no } set {} }
        var smartQuotesType: UITextSmartQuotesType { get { .no } set {} }
        var smartDashesType: UITextSmartDashesType { get { .no } set {} }
        var smartInsertDeleteType: UITextSmartInsertDeleteType { get { .no } set {} }
        var inlinePredictionType: UITextInlinePredictionType { get { .no } set {} }
        var isSecureTextEntry: Bool { get { true } set {} }
    }
}
