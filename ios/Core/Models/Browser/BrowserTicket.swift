import Foundation

/// What the website hands out to watch the agent's browser once: where its picture comes from, and a
/// short pass for it. The pass is a secret: it goes to that address alone, and is never written anywhere.
struct BrowserTicket: Equatable, CustomStringConvertible, CustomDebugStringConvertible {
    let viewer: URL
    let token: String
    /// Whether this pass lets the person drive.
    let control: Bool

    /// Nil unless the address is the kind the website uses: its own name, encrypted, and nothing else in it.
    init?(viewer: String?, token: String?, control: Bool?) {
        guard let viewer, let token, !token.isEmpty, let parts = URLComponents(string: viewer), let url = parts.url,
              parts.scheme == "wss", parts.user == nil, parts.password == nil, parts.query == nil, parts.fragment == nil,
              parts.port == nil || parts.port == 443, parts.path == "/viewer",
              let host = parts.host, Self.isName(host) else { return nil }
        self.viewer = url
        self.token = token
        self.control = control ?? false
    }

    /// The one place the page may connect to.
    var origin: String { "wss://" + (viewer.host ?? "") }

    /// A public name such as "a.b.example": no bare address, nothing on this network.
    static func isName(_ host: String) -> Bool {
        guard host.count <= 253, !host.hasSuffix(".local"), !host.hasSuffix(".localhost") else { return false }
        let labels = host.split(separator: ".", omittingEmptySubsequences: false)
        let allowed = Set("abcdefghijklmnopqrstuvwxyz0123456789-")
        guard labels.count >= 2, labels.allSatisfy({ !$0.isEmpty && $0.count <= 63 && $0.allSatisfy(allowed.contains) }) else { return false }
        return labels.last!.contains { $0.isLetter }
    }

    var description: String { "BrowserTicket" }
    var debugDescription: String { description }
}

/// The small page the picture is drawn in. It can run our own lines and the website's viewer, and reach
/// the one address in the ticket. The pass is handed over afterwards, never written in here.
enum BrowserScreenPage {
    /// The website's own copy of the viewer.
    static let viewer = "/cloud-browser/rfb.mjs"

    static func html(app: URL, origin: String, nonce: String, script: String, style: String) -> String {
        let library = app.appending(path: viewer).absoluteString
        let rules = ["default-src 'none'", "script-src 'nonce-\(nonce)' \(library)", "style-src 'unsafe-inline'", "img-src data: blob:",
                     "connect-src \(origin)", "base-uri 'none'", "form-action 'none'"].joined(separator: "; ")
        return """
        <!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="\(rules)">
        <meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no"><style>\(style)</style></head>
        <body><div id="screen"></div><script nonce="\(nonce)">const LIBRARY="\(library)";\(script)</script></body></html>
        """
    }
}

/// What to do when the picture stops.
enum BrowserRetry: Equatable {
    /// Try again after this many seconds, with a new pass.
    case again(after: Double)
    case stop(String)

    static let unreachable = "The browser could not be reached."
    private static let waits: [Double] = [1, 2, 4, 8, 16, 30]

    /// - Parameter failures: how many times in a row it has failed before this one.
    static func after(code: Int, failures: Int) -> BrowserRetry {
        // Too many watch it: trying again would only take somebody's place.
        if code == 4429 { return .stop("Too many windows are watching this browser. Close one, then try again.") }
        guard failures < waits.count else { return .stop(unreachable) }
        // A pass that ran out is no fault of the line.
        return .again(after: code == 4408 && failures == 0 ? 0 : waits[failures])
    }
}
