import SwiftUI

/// The board, one stage under another, with what it adds up to.
struct DealsPage: View {
    @State var adding = false
    @State private var pipelines: [DealPipeline] = []
    @State private var board: DealBoard?
    @State private var empty = false
    @State private var problem: String?
    @State private var showingClosed = false

    var body: some View {
        NIPage(leading: .back, ask: NIAsk(placeholder: "“Move the gala to yes”", context: "The person is on the Deals page\(board.map { ", pipeline \($0.pipeline.name) (table id \($0.pipeline.id))" } ?? "")."),
               refresh: { await load() }) { heading } trailing: {
            if board?.canEdit == true { NIRoundButton(icon: "plus", label: "Add a deal") { adding = true } }
        } content: {
            if let board { content(board) }
            else if empty { NIEmpty(title: "No deals yet", detail: "Set up your deals on the computer, and they come here.") }
            else { CRMFirstRead(problem: problem) { await load() } }
        }
        .task { await load() }
        .sheet(isPresented: $adding) {
            CRMSayItSheet(question: "Who’s it for, and what’s it worth?", example: "Opening night for the theater, $1,200") { await add($0) }
        }
        .onAppear { if crmPreviewShows("PhNewDeal") { adding = true } }
    }

    /// The name, and the other pipelines where there are any.
    @ViewBuilder private var heading: some View {
        if pipelines.count > 1, let now = board?.pipeline {
            Menu {
                ForEach(pipelines) { one in Button(one.name) { Task { await show(one) } } }
            } label: {
                HStack(spacing: 6) { Text(now.name).ni(.bar).lineLimit(1); NIIcon("chevron-down", size: 16) }.foregroundStyle(NI.foreground).frame(minHeight: 44)
            }
        } else { NIBarTitle("Deals") }
    }

    @ViewBuilder private func content(_ board: DealBoard) -> some View {
        let stages = board.pipeline.stages
        Text(DealSums.words(DealSums.total(DealSums.open(board.deals, stages))) ?? "Nothing open").ni(.big).foregroundStyle(NI.foreground).minimumScaleFactor(0.6)
        CRMQuietLine(text: DealSums.line(board.deals, stages)).padding(.top, 2)
        // A deal whose stage was renamed or never set still shows.
        let known = Set(stages.map(\.name)), loose = board.deals.filter { !known.contains($0.stage) }
        if !loose.isEmpty { section("No stage", loose, board) }
        ForEach(stages.filter { $0.kind == "open" }, id: \.self) { stage in
            let deals = board.deals.filter { $0.stage == stage.name }
            if !deals.isEmpty { section(stage.name, deals, board) }
        }
        let closed = stages.filter { $0.kind != "open" }.map { stage in (stage, board.deals.filter { $0.stage == stage.name }) }.filter { !$0.1.isEmpty }
        if !closed.isEmpty {
            if showingClosed { ForEach(closed, id: \.0) { section($0.0.name, $0.1, board) } }
            else {
                Button("Show the closed ones, \(closed.reduce(0) { $0 + $1.1.count })") { showingClosed = true }
                    .buttonStyle(.niPlain).padding(.top, 14)
            }
        }
    }

    @ViewBuilder private func section(_ name: String, _ deals: [Deal], _ board: DealBoard) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 0) {
            NIListHead(name, count: deals.count)
            Spacer(minLength: 8)
            if let sum = DealSums.words(DealSums.total(deals)) { Text(sum).ni(.small).foregroundStyle(NI.quiet) }
        }
        .accessibilityElement(children: .combine)
        ForEach(deals) { deal in
            Button { AppRouter.shared.open(.deals(.deal(id: deal.id))) } label: {
                let line = [board.who(deal), deal.value?.words].compactMap { $0 }.joined(separator: ", ")
                NIRow(title: deal.title, detail: line.isEmpty ? nil : Text(line))
            }
            .buttonStyle(.niPress)
        }
    }

    private func load() async {
        do {
            pipelines = try await DealsAPI.pipelines()
            guard let shown = pipelines.first(where: { $0.id == board?.pipeline.id }) ?? pipelines.first else { empty = true; return }
            board = try await DealsAPI.board(shown)
            empty = false
            problem = nil
        } catch {
            problem = AppAPI.words(error)
            if board != nil, !(error is CancellationError) { Toasts.shared.show(AppAPI.words(error)) }
        }
    }

    private func show(_ pipeline: DealPipeline) async {
        do { board = try await DealsAPI.board(pipeline) } catch { Toasts.shared.show(AppAPI.words(error)) }
    }

    private func add(_ words: String) async -> String? {
        guard let board else { return "The deals aren’t here yet. Try again." }
        let said = SpokenDeal(words)
        guard !said.title.isEmpty else { return "Say what it’s for, too." }
        guard let stage = board.pipeline.stages.first(where: { $0.kind == "open" }) ?? board.pipeline.stages.first else { return "This pipeline has no stages." }
        var values: [String: Any] = ["stage": stage.name]
        if let amount = said.amount {
            values["value"] = ["amount": amount, "currency": said.currency ?? board.fields.first { $0.key == "value" }?.currency ?? "USD"] as [String: Any]
        }
        do {
            let table = board.pipeline.id
            let made = try await DealsAPI.change(table, version: board.version, ["op": "insert_rows", "rows": [["title": said.title, "values": values] as [String: Any]]])
            DealsAPI.offerUndo("Added \(said.title)", table, made) { await load() }
            await load()
            return nil
        } catch let error as URLError where error.code != .notConnectedToInternet {
            await load()
            return "The answer got lost. Look whether it’s in the list before you add it again."
        } catch { return AppAPI.words(error) }
    }
}
