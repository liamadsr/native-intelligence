import SwiftUI
import WebKit

struct WebsitePage: View {
    @ObservedObject private var own = OwnAgent.shared
    @StateObject private var load = KeptLoad { try await GrowAPI.site() }
    @State private var visits: SiteVisits?
    @State private var later: Set<String> = []
    @Environment(\.openURL) private var openURL

    private var address: URL? { load.value?.site?.url.flatMap(URL.init(string:)) }

    var body: some View {
        NIPage("Website", ask: NIAsk(placeholder: "“Put the peonies on top”", context: context), refresh: { await refresh() }) {
            if let address { NIRoundButton(icon: "external-link", label: "See your website") { openURL(address) } }
        } content: {
            KeptContent(load) { kept in
                if kept.site == nil {
                    NIEmpty(title: "No website connected yet.", detail: "Tell \(own.name) its address below, or connect it on the computer.")
                } else {
                    numbers(kept)
                    if let change = kept.change, !later.contains(change.id) { card(change) }
                    if let failed = kept.failed { NIFold(icon: "triangle-alert", title: "The last change didn’t work", detail: failed).padding(.top, 14) }
                    pages(kept)
                    forms(kept)
                    changed(kept)
                }
            }
        }
        .task { visits = await GrowAPI.visits() }
        .task { await own.refresh() }
    }

    private func refresh() async {
        await load.refresh()
        visits = await GrowAPI.visits()
    }

    @ViewBuilder private func numbers(_ kept: KeptSite) -> some View {
        let month = Date.now.formatted(.dateTime.month(.wide))
        let forms = "\(kept.sent.formatted()) \(kept.sent == 1 ? "form" : "forms") sent"
        if let count = visits?.visits {
            PageHeading(title: "\(count.formatted()) \(count == 1 ? "visit" : "visits")", detail: "In \(month). \(forms).", type: .big)
        } else {
            PageHeading(title: "\(kept.sent.formatted()) \(kept.sent == 1 ? "form" : "forms") sent", detail: "In \(month).", type: .big)
        }
    }

    @ViewBuilder private func card(_ change: KeptSite.Change) -> some View {
        NIListHead(change.waits ? "Wants your yes" : "On its way")
        NICardFrame(vertical: 14) {
            Text(change.next ?? "A change to your website").ni(.bodyStrong)
            Text(line(change)).ni(.sub).foregroundStyle(NI.quiet).padding(.top, 2)
            if change.waits {
                HStack(spacing: 8) {
                    Button("Not now") { later.insert(change.id) }.buttonStyle(.niCard(.second))
                    Button("Show me") { AppRouter.shared.open(.grow(.siteChange)) }.buttonStyle(.niCard(.primary))
                }
                .padding(.top, 14)
            }
        }
    }

    private func line(_ change: KeptSite.Change) -> String {
        switch change.state {
        case "awaiting_yes": change.warn ?? change.now.map { "Now: \($0)" } ?? "Nothing on your website changes until you say yes."
        case "preparing": "\(own.name) is making it."
        default: "You said yes. It is going live."
        }
    }

    @ViewBuilder private func pages(_ kept: KeptSite) -> some View {
        NIListHead("Pages")
        let seen = visits?.pages ?? []
        if seen.isEmpty || !seen.contains(where: { $0.path == "/" }) { page("Front page", nil, address) }
        ForEach(seen, id: \.path) { one in
            page(GrowRules.pageName(one.path), "Seen \(one.views.formatted()) \(one.views == 1 ? "time" : "times") this month", address.flatMap { URL(string: one.path, relativeTo: $0)?.absoluteURL })
        }
    }

    private func page(_ name: String, _ detail: String?, _ url: URL?) -> some View {
        Button { if let url { AppRouter.shared.open(.grow(.sitePage(url: url.absoluteString, title: name))) } } label: {
            NIRow(title: name, detail: detail.map(Text.init))
        }
        .buttonStyle(.niPress)
        .disabled(url == nil)
    }

    @ViewBuilder private func forms(_ kept: KeptSite) -> some View {
        let forms = (kept.forms ?? []).filter { $0.gone != true }
        if !forms.isEmpty || kept.older != nil {
            NIListHead("Forms", count: forms.count + (kept.older == nil ? 0 : 1))
            if let older = kept.older { NIRow(title: older.name ?? "A form", detail: Text("\(older.thisMonth ?? 0) this month")) }
            ForEach(forms) { form in
                let state = switch form.state {
                case "working": "\(form.thisMonth ?? 0) this month"
                case "waiting": "Waiting for its first one"
                case "stopped": "Stopped"
                default: "Being set up"
                }
                NIRow(title: form.name ?? "A form", detail: Text((form.lost ?? 0) > 0 ? "\(state). \(form.lost ?? 0) came without an email or phone." : state))
            }
        }
    }

    @ViewBuilder private func changed(_ kept: KeptSite) -> some View {
        if let done = kept.changed, !done.isEmpty {
            NIListHead("Lately changed")
            ForEach(done.prefix(10)) { one in
                HStack(spacing: 0) {
                    NIRow(title: one.title ?? "A change", detail: AppAPI.date(one.at).map { Text("Changed \($0.formatted(.dateTime.month(.wide).day()))") }, line: false)
                    if one.undo == true, kept.canChange == true {
                        Button("Undo") { undo(one) }.font(.ni(13)).foregroundStyle(NI.quiet)
                            .padding(.leading, 14).frame(minHeight: 44).contentShape(Rectangle())
                            .accessibilityLabel("Undo: \(one.title ?? "this change")")
                    }
                }
                .overlay(alignment: .bottom) { NI.line.frame(height: 1) }
            }
        }
    }

    private func undo(_ one: KeptSite.Changed) {
        Task {
            do {
                try await GrowAPI.undo(one.id)
                Toasts.shared.show("Getting the old one ready. You say yes before it goes live.")
                await load.refresh()
            } catch { Toasts.shared.show(AppAPI.words(error)) }
        }
    }

    private var context: String {
        "The person is on the Website page. Their website: \(load.value?.site?.url ?? "none connected"). A change they ask for is to that website, and waits for their yes before it goes live."
    }
}

/// A web page in the design's rounded frame. Links stay on the site; anything else opens in the browser.
struct SiteFrame: View {
    let url: URL
    @State private var problem = false
    @State private var again = 0

    var body: some View {
        if problem {
            NILoadFailed(message: "The page didn’t load.") { problem = false; again += 1 }.padding(.horizontal, 6)
        } else {
            WebPage(url: url, failed: $problem)
                .id(again)
                .clipShape(UnevenRoundedRectangle(topLeadingRadius: 26, topTrailingRadius: 26, style: .continuous))
                .overlay { UnevenRoundedRectangle(topLeadingRadius: 26, topTrailingRadius: 26, style: .continuous).strokeBorder(NI.ring, lineWidth: 0.5) }
        }
    }

    private struct WebPage: UIViewRepresentable {
        let url: URL
        @Binding var failed: Bool

        func makeCoordinator() -> Coordinator { Coordinator(host: url.host(), failed: $failed) }
        func makeUIView(context: Context) -> WKWebView {
            let config = WKWebViewConfiguration()
            config.websiteDataStore = .nonPersistent()
            let web = WKWebView(frame: .zero, configuration: config)
            web.navigationDelegate = context.coordinator
            #if DEBUG
            if PreviewServer.on {
                web.loadHTMLString(PreviewServer.sitePage, baseURL: nil)
                return web
            }
            #endif
            web.load(URLRequest(url: url))
            return web
        }
        func updateUIView(_ web: WKWebView, context: Context) {}

        final class Coordinator: NSObject, WKNavigationDelegate {
            let host: String?
            @Binding var failed: Bool
            init(host: String?, failed: Binding<Bool>) { self.host = host; _failed = failed }

            func webView(_ web: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
                if (error as NSError).code != NSURLErrorCancelled { failed = true }
            }
            func webView(_ web: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
                guard action.navigationType == .linkActivated, let to = action.request.url, to.host() != host else { return decisionHandler(.allow) }
                decisionHandler(.cancel)
                if ["https", "http"].contains(to.scheme) { UIApplication.shared.open(to) }
            }
        }
    }
}

struct SiteLookPage: View {
    let url: String
    let title: String

    var body: some View {
        NIPageFrame(leading: .back, ask: NIAsk(placeholder: "Say what to change", context: "The person is looking at the page “\(title)” of their website (\(url)). What they say is about this page.")) {
            NIBarTitle(title)
        } trailing: {
            if let link = URL(string: url) { SharePage(link: link) }
        } content: {
            if let link = URL(string: url) { SiteFrame(url: link).padding(.horizontal, 14) }
        }
    }
}

private struct SharePage: View {
    let link: URL
    var body: some View {
        ShareLink(item: link) {
            NIIcon("share", size: 21).foregroundStyle(NI.foreground).frame(width: 44, height: 44).niRaised(Circle())
        }
        .buttonStyle(.niPress)
        .accessibilityLabel("Share this page")
    }
}

/// A change to look at before it is live.
struct SiteChangePage: View {
    @StateObject private var load = KeptLoad { try await GrowAPI.site() }
    @State private var busy = false

    private var change: KeptSite.Change? { load.value?.change.flatMap { $0.waits ? $0 : nil } }
    private var link: URL? { change?.previewUrl.flatMap(URL.init(string:)) }

    var body: some View {
        NIPageFrame(leading: .back) { NIBarTitle("Look first") } trailing: { if let link { SharePage(link: link) } } content: {
            VStack(alignment: .leading, spacing: 0) {
                if let change {
                    Text(change.next ?? "A change to your website").ni(.bodyStrong).padding(.horizontal, 6)
                    if let warn = change.warn { Text(warn).ni(.small).foregroundStyle(NI.quiet).padding(.horizontal, 6) }
                    if let link { SiteFrame(url: link).padding(.top, 10) }
                    else { Text("There is no picture of this one. Ask below, and your agent describes it.").ni(.body).foregroundStyle(NI.quiet).padding(.horizontal, 6).padding(.top, 10) }
                } else {
                    KeptContent(load) { _ in NIEmpty(title: "Nothing waits for you here.") }.padding(.horizontal, 6)
                }
            }
            .foregroundStyle(NI.foreground)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .padding(.horizontal, 14)
            .safeAreaInset(edge: .bottom, spacing: 0) {
                VStack(spacing: 2) {
                    if let card = change?.card {
                        HStack(spacing: 8) {
                            Button("Not now") { AppRouter.shared.back() }.buttonStyle(.niSecond)
                            Button("Put it live") { live(card) }.buttonStyle(.niPrimary)
                        }
                        .disabled(busy)
                        .padding(.horizontal, 14).padding(.top, 8)
                    } else if change != nil {
                        Text("Whoever asked for this change says yes to it.").ni(.small).foregroundStyle(NI.quiet).padding(.top, 8)
                    }
                    NIDock(ask: NIAsk(placeholder: "Say what to change", context: "The person is looking at a change to their website that waits for their yes: \(change?.next ?? "") (change id \(change?.id ?? "")). What they say is about this change."))
                }
                .background(NI.background)
            }
        }
        .task { await load.refresh() }
    }

    private func live(_ card: String) {
        busy = true
        Task {
            do {
                try await NeedsYou.shared.answer(card, .accept)
                Toasts.shared.show("On its way. It is live in a few minutes.")
                AppRouter.shared.back()
            } catch {
                Toasts.shared.show(AppAPI.words(error))
                await load.refresh()
            }
            busy = false
        }
    }
}
