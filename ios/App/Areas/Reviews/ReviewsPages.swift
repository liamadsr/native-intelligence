import SwiftUI

struct ReviewsPage: View {
    enum Which: String, CaseIterable { case open, closed, all; var word: String { rawValue.prefix(1).uppercased() + rawValue.dropFirst() } }

    @State private var which = Which.open
    @State private var pages: [Which: ReviewsAPI.Page] = [:]
    @State private var problem: Error?
    @State private var picking = false
    @State private var busy: String?

    var body: some View {
        NIPage("Reviews", ask: NIAsk(placeholder: "Ask what changed", context: context), refresh: { await load() }) {
            NIRoundButton(icon: "list-filter", label: "All, open or closed") { picking = true }
        } content: {
            if let problem, pages[which] == nil { failed(problem) }
            else if let page = pages[which] { list(page.prs) }
            else { ProgressView().tint(NI.quiet).frame(maxWidth: .infinity).padding(.top, 40) }
        }
        .task(id: which) { await load() }
        .sheet(isPresented: $picking) { filter }
        #if DEBUG
        .task { if PreviewServer.value("-previewPage") == "PhRevFilter" { picking = true } }
        #endif
    }

    @ViewBuilder private func failed(_ problem: Error) -> some View {
        switch (problem as? EveHTTPError)?.code {
        case "github_not_connected": NIEmpty(title: "Reviews are for people with code.", detail: "Connect GitHub on the computer, and changes to it show here.")
        case "FORBIDDEN": NIEmpty(title: "Reviews are for members of this space.")
        default:
            if (problem as? EveHTTPError)?.status == 403 { NIEmpty(title: "Reviews are for members of this space.") }
            else { NILoadFailed(message: AppAPI.words(problem)) { Task { await load() } } }
        }
    }

    @ViewBuilder private func list(_ all: [CodeChange]) -> some View {
        let mine = all.filter(\.needsYou)
        let rest = all.filter { !$0.needsYou }
        if all.isEmpty { NIEmpty(title: which == .open ? "Nothing waits." : "Nothing here.") }
        if !mine.isEmpty {
            NIListHead("Needs you", count: mine.count).firstOnPage()
            ForEach(mine) { card($0).padding(.bottom, 12) }
        }
        if !rest.isEmpty {
            NIListHead(which == .all ? "The rest" : which.word, count: rest.count).firstOnPage(mine.isEmpty)
            ForEach(rest) { change in
                Button { open(change) } label: {
                    NIRow(title: change.title, detail: Text(change.waits ?? "Ready")) {
                        NIIcon(change.draft == true ? "git-pull-request-draft" : "git-pull-request", size: 22)
                            .foregroundStyle(change.draft == true ? NI.quiet : change.state == "open" ? NI.Ink.green : NI.Ink.purple)
                    }
                }
                .buttonStyle(.niPress)
            }
        }
    }

    private func card(_ change: CodeChange) -> some View {
        NICardFrame {
            NICardHead(section: .reviews, text: "\(change.repo), number \(change.number)")
            Text(change.title).ni(.card)
            Text(change.summary).ni(.sub).foregroundStyle(NI.quiet).padding(.top, 4)
            HStack(spacing: 8) {
                if change.waits == nil {
                    Button("See the change") { open(change) }.buttonStyle(.niCard(.second))
                    Button("Put it live") { merge(change) }.buttonStyle(.niCard(.primary)).disabled(busy != nil)
                } else {
                    Button("See the change") { open(change) }.buttonStyle(.niCard(.primary))
                }
            }
            .padding(.top, 14)
        }
    }

    private var filter: some View {
        NISheet {
            ForEach(Which.allCases, id: \.self) { one in
                Button { which = one; picking = false } label: {
                    NIRow(title: one.word, detail: pages[one]?.total.map { Text("\($0) \(one == .open ? "now" : "in all")") }, trail: {
                        if one == which { NIIcon("check", size: 20).foregroundStyle(NI.foreground) }
                    })
                }
                .buttonStyle(.niPress)
            }
        }
        .task { for one in Which.allCases where pages[one] == nil { pages[one] = try? await ReviewsAPI.list(one.rawValue) } }
    }

    private func open(_ change: CodeChange) { AppRouter.shared.open(.reviews(.change(repo: change.repo, number: change.number))) }

    private func load() async {
        let asked = which
        do {
            pages[asked] = try await ReviewsAPI.list(asked.rawValue)
            problem = nil
        } catch { if !Task.isCancelled { problem = error } }
    }

    private func merge(_ change: CodeChange) {
        busy = change.id
        Task {
            do {
                try await ReviewsAPI.merge(change)
                Toasts.shared.show("It’s in. It goes live with your next build.")
            } catch { Toasts.shared.show(AppAPI.words(error)) }
            await load()
            busy = nil
        }
    }

    private var context: String {
        let all = pages[which]?.prs.prefix(20).map { "\($0.repo) number \($0.number): \($0.title)" }.joined(separator: "; ") ?? ""
        return "The person is on the Reviews page. Changes: \(all)."
    }
}

/// One change: what it does, what checked it, and the files it touches.
struct ChangePage: View {
    let repo: String
    let number: Int
    @StateObject private var load: KeptLoad<CodeChangeFull>
    @State private var busy = false
    @State private var opened: Set<String> = []
    @Environment(\.openURL) private var openURL

    init(repo: String, number: Int) {
        self.repo = repo
        self.number = number
        _load = StateObject(wrappedValue: KeptLoad { try await ReviewsAPI.one(repo, number) })
    }

    private var ask: NIAsk {
        NIAsk(placeholder: "Ask what changed", context: "The person is looking at the code change \(repo) number \(number): \(load.value?.pr.title ?? "").")
    }

    var body: some View {
        if let full = load.value, full.pr.waits == nil, full.mergeBlocker == nil {
            PairDockPage(title: "The change", ask: ask, no: "Not yet", yes: "Put it live", busy: busy, onNo: { AppRouter.shared.back() }, onYes: { merge(full.pr) }) { content }
        } else {
            NIPage("The change", ask: ask, refresh: { await load.refresh() }) { content }
        }
    }

    private var content: some View {
        KeptContent(load) { full in
            PageHeading(title: full.pr.title, detail: "\(repo), number \(number). \(full.pr.from).")
            if let body = full.body?.trimmingCharacters(in: .whitespacesAndNewlines), !body.isEmpty { ReplyWords(text: ChatReplyText.strippingComments(body)).padding(.top, 18) }
            VStack(spacing: 0) {
                if let why = full.mergeBlocker, full.pr.state == "open" {
                    StepLine(text: full.pr.waits ?? why) { NIIcon("clock", size: 20).foregroundStyle(NI.Ink.amber) }
                }
                checks(full)
            }
            .padding(.top, 10)
            NIListHead("What it touches", count: full.files?.count)
            ForEach(full.files ?? [], id: \.self) { file($0) }
            if let url = full.pr.url.flatMap(URL.init(string:)) {
                Button { openURL(url) } label: {
                    NIRow(title: "Open it on GitHub", line: false, trail: { NIIcon("external-link", size: 18).foregroundStyle(NI.quiet) })
                }
                .buttonStyle(.niPress)
            }
        }
    }

    @ViewBuilder private func checks(_ full: CodeChangeFull) -> some View {
        let all = full.checks ?? []
        let fine = ["success", "neutral", "skipped"]
        let bad = all.filter { !fine.contains($0.outcome ?? "") }
        if all.isEmpty { StepLine(text: "Nothing checked it") { NIIcon("circle", size: 20).foregroundStyle(NI.quiet) } }
        else if bad.isEmpty { StepLine(text: "Every check passed", detail: "\(all.count) of them") { NIIcon("check", size: 20).foregroundStyle(NI.Ink.green) } }
        ForEach(bad, id: \.self) { check in
            let running = check.outcome == "pending"
            StepLine(text: check.name ?? "A check", detail: running ? "Still going" : "Didn’t pass") {
                NIIcon(running ? "clock" : "circle-alert", size: 20).foregroundStyle(running ? NI.quiet : NI.Ink.red)
            }
        }
    }

    @ViewBuilder private func file(_ file: CodeChangeFull.File) -> some View {
        let shown = opened.contains(file.filename)
        Button { if shown { opened.remove(file.filename) } else { opened.insert(file.filename) } } label: {
            NIRow(title: file.filename, detail: Text("\(file.additions ?? 0) added, \(file.deletions ?? 0) taken out"), trail: { NIIcon(shown ? "chevron-down" : "chevron-right", size: 18).foregroundStyle(NI.quiet) })
        }
        .buttonStyle(.niPress)
        .disabled(file.patch == nil)
        if shown, let patch = file.patch {
            let lines = patch.split(separator: "\n", omittingEmptySubsequences: false)
            ScrollView(.horizontal, showsIndicators: false) {
                LazyVStack(alignment: .leading, spacing: 0) {
                    ForEach(Array(lines.prefix(400).enumerated()), id: \.offset) { _, line in
                        Text(line.isEmpty ? " " : String(line)).font(.system(.caption, design: .monospaced))
                            .foregroundStyle(line.hasPrefix("+") ? NI.Ink.green : line.hasPrefix("-") ? NI.Ink.red : NI.foreground)
                    }
                }
                .padding(12)
            }
            .frame(maxHeight: 420)
            .background(NI.muted, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
            .padding(.vertical, 8)
            if lines.count > 400 { Text("The rest is on GitHub.").ni(.small).foregroundStyle(NI.quiet) }
        }
    }

    private func merge(_ change: CodeChange) {
        busy = true
        Task {
            do {
                try await ReviewsAPI.merge(change)
                Toasts.shared.show("It’s in. It goes live with your next build.")
                AppRouter.shared.back()
            } catch {
                Toasts.shared.show(AppAPI.words(error))
                await load.refresh()
            }
            busy = false
        }
    }
}
