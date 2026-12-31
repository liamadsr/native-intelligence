import Charts
import SwiftUI

private func rankColor(_ place: Int?) -> Color { (place ?? 99) <= 10 ? NI.Ink.green : NI.Ink.amber }

struct SeoPage: View {
    @StateObject private var load = KeptLoad { try await GrowAPI.seo() }
    @State private var asking = false
    @State private var checking = false
    @State private var cost: Double?

    private var tracker: RankTracker? { load.value?.tracker }

    var body: some View {
        NIPage("SEO", ask: NIAsk(placeholder: "Ask how you’re doing", context: context), refresh: { await load.refresh() }) {
            if let tracker, load.value?.configured == true {
                NIRoundButton(icon: "refresh-cw", label: "Check again") { check(tracker.id, confirmed: false) }
                    .disabled(checking || tracker.checking)
            }
        } content: {
            KeptContent(load) { now in
                if !now.configured { NIEmpty(title: "SEO isn’t set up here yet.", detail: "It is set up on the computer.") }
                else if now.words.isEmpty {
                    NIEmpty(title: "No searches followed yet.", detail: now.tracker?.skipMessage ?? "Say what people type to find you, and it gets checked on Google.")
                } else { top(now) }
                fix(now)
            }
        }
        .confirmationDialog("Check Google again?", isPresented: $asking, titleVisibility: .visible) {
            Button("Check now") { if let tracker { check(tracker.id, confirmed: true) } }
        } message: { Text(cost.map { "This check costs about \($0.formatted(.currency(code: "USD"))). It comes out of your SEO budget." } ?? "This one is a bigger check, and it comes out of your SEO budget.") }
    }

    @ViewBuilder private func top(_ now: SeoNow) -> some View {
        let best = now.words.first { $0.pinned == true && $0.spot?.position != nil } ?? now.words.filter { $0.spot?.position != nil }.min { ($0.spot?.position ?? 99) < ($1.spot?.position ?? 99) }
        if let best, let place = best.spot?.position {
            PageHeading(title: "\(GrowRules.place(place)) on Google", detail: "For “\(best.keyword)”. \(best.line).", type: .big)
        } else if now.words.allSatisfy({ $0.spot == nil || $0.spot?.status == "not_checked" }) {
            PageHeading(title: "Not checked yet", detail: "Nobody has looked these up on Google yet.", type: .big)
        } else {
            PageHeading(title: "Not on Google yet", detail: "None of the searches checked so far shows your website.", type: .big)
        }
        if now.tracker?.checking == true { Text("Checking again now. It can take an hour.").ni(.small).foregroundStyle(NI.quiet).padding(.top, 6) }
        NIListHead("What people type")
        ForEach(now.words) { word in
            Button { if let tracker = now.tracker { AppRouter.shared.open(.grow(.keyword(tracker: tracker.id, id: word.id))) } } label: {
                NIRow(title: word.keyword, detail: Text(word.line), trail: {
                    if let place = word.spot?.position { Text(GrowRules.place(place)).font(.ni(13, .medium)).foregroundStyle(rankColor(place)) }
                })
            }
            .buttonStyle(.niPress)
        }
        let more = [now.words.count >= 50 ? "These are the first 50 searches." : nil, now.others > 0 ? "\(now.others) more \(now.others == 1 ? "website is" : "websites are") followed on the computer." : nil].compactMap { $0 }
        if !more.isEmpty { Text(more.joined(separator: " ")).ni(.small).foregroundStyle(NI.quiet).padding(.top, 10) }
    }

    @ViewBuilder private func fix(_ now: SeoNow) -> some View {
        if now.configured, now.issuesMissing { Text("What there is to fix couldn’t be loaded.").ni(.small).foregroundStyle(NI.quiet).padding(.top, 14) }
        if let audit = now.audit, !now.issues.isEmpty {
            NIListHead("To fix", count: now.issues.count)
            ForEach(now.issues) { issue in
                Button { AppRouter.shared.open(.grow(.seoIssue(audit: audit, type: issue.type))) } label: {
                    NIRow(title: issue.title ?? "Something on your website", detail: issue.count.map { Text("On \($0) \($0 == 1 ? "page" : "pages")") }, lead: {
                        NIIcon("triangle-alert", size: 20).foregroundStyle(NI.Ink.amber)
                    }) { NIChevron() }
                }
                .buttonStyle(.niPress)
            }
        }
    }

    private func check(_ id: String, confirmed: Bool) {
        checking = true
        Task {
            do {
                try await GrowAPI.check(id, confirmed: confirmed)
                Toasts.shared.show("Checking. It can take an hour.")
                await load.refresh()
            } catch let error as EveHTTPError where error.code == "NEEDS_GO_AHEAD" {
                cost = (error.details?["estimate"] as? [String: Any])?["per_check_usd"] as? Double
                asking = true
            }
            catch { Toasts.shared.show(AppAPI.words(error)) }
            checking = false
        }
    }

    private var context: String {
        let words = load.value?.words.prefix(20).map { "\($0.keyword): \($0.spot?.position.map(GrowRules.place) ?? $0.line)" }.joined(separator: "; ") ?? ""
        return "The person is on the SEO page (rank tracker id \(tracker?.id ?? "none"), \(tracker?.domain ?? "")). Places on Google: \(words)."
    }
}

struct SeoKeywordPage: View {
    let tracker: String
    let id: String
    @ObservedObject private var own = OwnAgent.shared
    @StateObject private var load: KeptLoad<(word: RankWord, points: [RankPoint])>

    init(tracker: String, id: String) {
        self.tracker = tracker
        self.id = id
        _load = StateObject(wrappedValue: KeptLoad {
            async let words = GrowAPI.words(tracker)
            async let points = GrowAPI.history(tracker, id)
            guard let word = try await words.first(where: { $0.id == id }) else { throw EveHTTPError(status: 404, code: nil, message: "This search isn’t followed any more.") }
            return (word, try await points)
        })
    }

    private var context: String {
        "The person is looking at one search on Google: “\(load.value?.word.keyword ?? "")” (keyword id \(id), rank tracker id \(tracker)). \(load.value?.word.line ?? "")"
    }

    var body: some View {
        NIPage(leading: .back, ask: NIAsk(placeholder: "Ask how you’re doing", context: context), refresh: { await load.refresh() }) { EmptyView() } trailing: { EmptyView() } content: {
            KeptContent(load) { found in
                PageHeading(title: found.word.keyword, detail: found.word.spot?.position.map { "\(GrowRules.place($0)) on Google. \(found.word.line)." } ?? "\(found.word.line).")
                chart(found.points)
                NIListHead("What to do")
                Text("\(own.name) can look at who is above you, and say what would move you up.").ni(.body)
                    .padding(.horizontal, 16).padding(.vertical, 14).frame(maxWidth: .infinity, alignment: .leading)
                    .background(NI.muted, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
                Button("Ask \(own.name)") {
                    Task { _ = await AskAnywhere.shared.send("What would move me up for “\(found.word.keyword)” on Google?", context: context) }
                }
                .buttonStyle(.niPrimary).padding(.top, 12)
            }
        }
        .task { await own.refresh() }
    }

    @ViewBuilder private func chart(_ points: [RankPoint]) -> some View {
        let placed = points.compactMap { point -> (at: Date, place: Int)? in
            guard let at = AppAPI.date(point.checkedAt), let place = point.position else { return nil }
            return (at, place)
        }
        if placed.count > 1, let first = placed.first, let last = placed.last {
            let low = max(placed.map(\.place).max() ?? 10, 10)
            Chart(placed, id: \.at) { point in
                LineMark(x: .value("Day", point.at), y: .value("Place", point.place))
                    .foregroundStyle(NI.agent).lineStyle(StrokeStyle(lineWidth: 3, lineCap: .round, lineJoin: .round))
                if point.at == last.at { PointMark(x: .value("Day", point.at), y: .value("Place", point.place)).foregroundStyle(NI.agent).symbolSize(90) }
            }
            // First place is at the top.
            .chartYScale(domain: .automatic(includesZero: false, reversed: true))
            .chartYAxis {
                AxisMarks(values: [1, (1 + low) / 2, low]) { _ in AxisGridLine().foregroundStyle(NI.line) }
            }
            .chartXAxis(.hidden)
            .frame(height: 120)
            .padding(.top, 18)
            .accessibilityLabel("From \(GrowRules.place(first.place)) to \(GrowRules.place(last.place)) since \(first.at.formatted(.dateTime.month(.wide).day()))")
            HStack {
                Text(first.at.formatted(.dateTime.month(.wide).day()))
                Spacer()
                Text(last.at.formatted(.dateTime.month(.wide).day()))
            }
            .ni(.caption).foregroundStyle(NI.quiet).padding(.top, 6)
        } else {
            Text("A line shows here after two checks.").ni(.small).foregroundStyle(NI.quiet).padding(.top, 14)
        }
    }
}

struct SeoIssuePage: View {
    let audit: String
    let type: String
    @StateObject private var load: KeptLoad<SiteIssue>

    init(audit: String, type: String) {
        self.audit = audit
        self.type = type
        _load = StateObject(wrappedValue: KeptLoad {
            guard let issue = try await GrowAPI.issues(audit).first(where: { $0.type == type }) else { throw EveHTTPError(status: 404, code: nil, message: "This is fixed, or was checked again.") }
            return issue
        })
    }

    private var context: String {
        "The person is looking at a problem the website check found: \(load.value?.title ?? type) (issue type \(type), site audit id \(audit)). How to fix it: \(load.value?.howToFix ?? "")"
    }

    var body: some View {
        NIPage(leading: .back, ask: NIAsk(placeholder: "Ask, or change it", context: context)) { EmptyView() } trailing: { EmptyView() } content: {
            KeptContent(load) { issue in
                PageHeading(title: issue.title ?? "Something to fix", detail: issue.explanation)
                NICardFrame {
                    if let count = issue.count { NIPair("Found on", "\(count) \(count == 1 ? "page" : "pages")") }
                    if let fix = issue.howToFix {
                        Text("What to do").ni(.body).foregroundStyle(NI.quiet).padding(.top, 12)
                        Text(fix).ni(.body).padding(.top, 2)
                    }
                    HStack(spacing: 8) {
                        Button("Leave it") { AppRouter.shared.back() }.buttonStyle(.niCard(.second))
                        Button("Fix it") {
                            Task { _ = await AskAnywhere.shared.send("Fix this on my website: \(issue.title ?? "what the check found")", context: context) }
                        }
                        .buttonStyle(.niCard(.primary))
                    }
                    .padding(.top, 14)
                }
                .padding(.top, 18)
            }
        }
    }
}
