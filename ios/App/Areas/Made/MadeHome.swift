import SwiftUI

/// Made for you: the docs and pages the agents made, newest first, then what changed lately. Nothing
/// that waits for the person is here; that is on To do.
struct MadeHome: View {
    /// One of the bar's places, or a page over another.
    var place = true

    private enum Shown: Hashable { case all, docs, pages }

    @ObservedObject private var store = MadeStore.shared
    @ObservedObject private var own = OwnAgent.shared
    @ObservedObject private var account = SupabaseManager.shared
    @State private var shown = Shown.all

    private var nothing: Bool { store.new.isEmpty && store.recent.isEmpty && store.pagesProblem == nil }
    private var rows: [MadeStore.Row] { shown == .all ? store.recent : shown == .docs ? store.docs : store.pages }

    var body: some View {
        NIPage("Made for you", leading: place ? .menu : .back, ask: NIAsk(placeholder: "“Make a price list”", context: "The person is on Made for you: the docs and pages that were made for them."), tabs: place,
               refresh: { await store.load() }) {
            NISearchAndMe(name: account.personName)
        } content: {
            if !store.loaded { CRMFirstRead(problem: store.problem) { await store.load() } }
            else if nothing { empty }
            else { lists }
        }
        .task {
            #if DEBUG
            switch PreviewServer.value("-previewPage") { case "PhMadeDocs": shown = .docs; case "PhMadePages": shown = .pages; default: break }
            #endif
            await store.load()
        }
        .task { await own.refresh() }
    }

    @ViewBuilder private var lists: some View {
        NISegments(options: [(.all, "All"), (.docs, "Docs"), (.pages, "Pages")], selection: $shown)
        if shown != .pages, !store.new.isEmpty {
            NIListHead("New", count: store.new.count)
            LazyVGrid(columns: [GridItem(.flexible(), spacing: 14, alignment: .top), GridItem(.flexible(), alignment: .top)], spacing: 18) {
                ForEach(store.new) { card in
                    Button { store.open(card) } label: { MadeCard(card: card) }.buttonStyle(.niPress)
                }
            }
            .padding(.top, 6)
        }
        if !rows.isEmpty {
            NIListHead(shown == .pages ? "Recent pages" : shown == .docs ? "Recent docs" : "Recent pages and docs")
            ForEach(rows) { row in
                Button { AppRouter.shared.open(row.route) } label: {
                    NIRow(title: row.title, detail: row.detail.isEmpty ? nil : Text(row.detail)) {
                        if let kind = row.kind { DriveIcon(kind: kind) } else { NIIcon("globe", size: 22).foregroundStyle(NI.Ink.teal) }
                    }
                }
                .buttonStyle(.niPress)
            }
        }
        if shown != .docs, let problem = store.pagesProblem {
            Text("Your pages couldn’t be read. \(problem)").ni(.sub).foregroundStyle(NI.quiet).padding(.top, 18)
        } else if shown == .pages, rows.isEmpty {
            Text("No pages yet. A page \(own.name) changes on your website shows up here.").ni(.sub).foregroundStyle(NI.quiet).padding(.top, 18)
        } else if shown == .docs, rows.isEmpty, store.new.isEmpty {
            Text("No docs yet.").ni(.sub).foregroundStyle(NI.quiet).padding(.top, 18)
        }
    }

    private var empty: some View {
        VStack(spacing: 0) {
            Text("Nothing here yet")
                .font(.custom("NINotoSerif-Light", size: 30, relativeTo: .title)).tracking(-0.6)
                .foregroundStyle(NI.foreground)
                .accessibilityAddTraits(.isHeader)
            Text("Ask \(own.name) for a doc or a page. It shows up here once it’s done.")
                .ni(.body).foregroundStyle(NI.quiet).padding(.top, 10).frame(maxWidth: 280)
            Button("Ask for something") {
                AgentCall.shared.start(about: "The person wants something made for them: a doc or a page. Ask what it should be.")
                if AgentCall.shared.isOn { AppRouter.shared.go(to: .home) }
            }
            .buttonStyle(.niSecond).fixedSize().padding(.top, 24)
        }
        .multilineTextAlignment(.center)
        .frame(maxWidth: .infinity)
        .padding(.top, 130)
    }
}

/// A doc, with a small picture of its first lines.
private struct MadeCard: View {
    let card: MadeStore.Card

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            MadePaper(title: card.title, lines: MadeRules.lines(card.words))
            Text(card.title).ni(.head).fontWeight(.medium).lineLimit(3).foregroundStyle(NI.foreground).padding(.top, 10)
            Text(card.line).ni(.caption).foregroundStyle(NI.quiet).padding(.top, 1)
        }
        .multilineTextAlignment(.leading)
        .frame(maxWidth: .infinity, alignment: .leading)
        .contentShape(Rectangle())
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(card.title). \(card.line)")
        .accessibilityAddTraits(.isButton)
    }
}

/// The sheet of paper: its name and headings in words, the rest as grey lines. White in the dark too.
private struct MadePaper: View {
    let title: String
    let lines: [MadeRules.Line]

    var body: some View {
        VStack(alignment: .leading, spacing: 7) {
            Text(title).font(.custom("NIInter-SemiBold", fixedSize: 12)).lineLimit(1).padding(.bottom, 2)
            ForEach(Array(lines.enumerated()), id: \.offset) { _, line in
                switch line {
                case .heading(let words): Text(words).font(.custom("NIInter-SemiBold", fixedSize: 9.5)).lineLimit(1).padding(.top, 5)
                case .words(let part):
                    Capsule().fill(Color(white: 0.89)).frame(height: 5).frame(maxWidth: .infinity)
                        .scaleEffect(x: part, anchor: .leading)
                }
            }
        }
        .foregroundStyle(Color(white: 0.09))
        .padding([.horizontal, .top], 16)
        .frame(maxWidth: .infinity, alignment: .topLeading)
        .frame(height: 148, alignment: .top)
        .background(.white)
        .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
        .overlay { RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(.black.opacity(0.07)) }
        .shadow(color: .black.opacity(0.1), radius: 8, y: 6)
    }
}

enum MadeRules {
    enum Line: Equatable { case heading(String), words(Double) }

    /// The first lines of a document's markdown, as its small picture draws them.
    static func lines(_ markdown: String, limit: Int = 9) -> [Line] {
        var lines: [Line] = []
        for raw in markdown.split(separator: "\n") {
            let text = raw.trimmingCharacters(in: .whitespaces)
            if text.isEmpty || text == "---" || text.hasPrefix("```") { continue }
            if text.hasPrefix("#") {
                let words = text.drop { $0 == "#" }.trimmingCharacters(in: CharacterSet(charactersIn: " *_"))
                if !words.isEmpty { lines.append(.heading(words)) }
            } else {
                // About forty letters fill a line of it.
                var left = text.count
                while left > 0, lines.count < limit {
                    lines.append(.words(min(1, max(0.3, Double(left) / 40))))
                    left -= 40
                }
            }
            if lines.count >= limit { break }
        }
        return lines
    }
}
