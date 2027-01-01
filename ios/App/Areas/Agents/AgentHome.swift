import SwiftUI

/// The agent's own page: what it is on, what it was told to remember, and what it did. In the bar with the
/// agent in it, this is also where everything there is to do is.
struct AgentHome: View {
    enum Part: Hashable { case work, notes, done }

    /// One of the bar's places, or a page over another.
    var place = false
    @State var part = Part.work
    @ObservedObject private var own = OwnAgent.shared
    @ObservedObject private var needs = NeedsYou.shared
    @ObservedObject private var call = AgentCall.shared
    @StateObject private var work = KeptLoad { try await OwnWork.read() }
    @StateObject private var notes = KeptLoad { try await AgentsAPI.remembered() }

    private var doing: [NeedsYou.WorkRow] { needs.workingOwn.filter { $0.status != "queued" } }

    var body: some View {
        NIPage(own.name, leading: place ? .menu : .back, ask: ask, tabs: place, refresh: refresh) {
            NIRoundButton(icon: "settings", label: "Name and model") { AppRouter.shared.open(.agents(.name)) }
        } content: {
            hero
            NISegments(options: [(.work, place ? "To do" : "Work"), (.notes, "Notes"), (.done, "Done")], selection: $part)
            switch part {
            case .work: if place { BrowserCard(); TodoLists(onAgent: true) } else { OwnWorkList(work: work, doing: doing) }
            case .notes: AgentNotes(load: notes)
            case .done: OwnDoneList(work: work)
            }
        }
        .task { await refresh() }
        #if DEBUG
        .task {
            switch PreviewServer.value("-previewPage") {
            case "PhVarNotes", "PhKnows": part = .notes
            case "PhVarDone", "PhMyDone": part = .done
            default: break
            }
        }
        #endif
    }

    private var hero: some View {
        HStack(spacing: 28) {
            let waits = place && needs.count > 0
            let busy = !doing.isEmpty
            iOSAgentOrb(status: waits ? .needs : busy ? .working : .resting, size: waits || busy ? 56 : 40)
            VStack(alignment: .leading, spacing: 2) {
                Text(waits ? AgentsRules.needYou(needs.count) : needs.loaded ? AgentsRules.onNow(doing.count) : " ").ni(.title).accessibilityAddTraits(.isHeader)
                Text(under(waits)).ni(.sub).foregroundStyle(NI.quiet)
            }
            .foregroundStyle(NI.foreground)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.top, 12).padding(.bottom, 20).padding(.leading, 16).padding(.trailing, 4)
    }

    private func under(_ waits: Bool) -> String {
        let past = work.value?.yesterday.flatMap { $0 > 0 ? "\($0) done yesterday" : nil }
        guard waits else { return past ?? " " }
        let now = AgentsRules.onNow(doing.count)
        return past.map { "\(now), \($0)" } ?? now
    }

    private var ask: NIAsk {
        switch part {
        case .notes:
            return NIAsk(placeholder: "“Remember that…”", context: "The person is on the page of what you remember about them and their work. If they say what to remember or forget, do that.")
        default:
            guard place else { return NIAsk(placeholder: "Give \(own.name) a job", context: "The person is on your own page, with what you are on and what you did. What they write is a job for you.") }
            var ask = NIAsk(placeholder: "Add something to do", context: "The person is on your page, with everything there is to do.")
            // During a talk the words belong to the talk.
            if !call.isOn { ask.submit = { words in await MyTodos.shared.add(words) } }
            return ask
        }
    }

    private func refresh() async {
        async let name: Void = own.refresh()
        async let cards: Void = needs.refresh()
        async let did: Void = work.refresh()
        async let knows: Void = notes.refresh()
        async let lists: Void = place ? TodoLists.refresh() : ()
        _ = await (name, cards, did, knows, lists)
    }
}

/// What the person's own agent did lately, and what it does on a schedule.
struct OwnWork {
    let yesterday: Int?
    let done: [(day: Date, jobs: [AgentJob])]
    let next: [AgentFlow]

    @MainActor static func read() async throws -> OwnWork {
        let all = try await AgentsAPI.everyone()
        guard let seat = all.roster.first(where: \.isOwn) else { return OwnWork(yesterday: nil, done: [], next: []) }
        let past = try await AgentsAPI.one(seat.id)
        let done = past.items.filter { ["done", "succeeded"].contains($0.status) }.compactMap { job in AppAPI.date(job.finishedAt).map { (job, $0) } }.sorted { $0.1 > $1.1 }
        let count = AgentsRules.doneYesterday(finished: done.map(\.1), oldest: past.items.compactMap { AppAPI.date($0.finishedAt) }.min(), limit: 300, count: past.items.count, now: .now)
        let days = Dictionary(grouping: done) { Calendar.current.startOfDay(for: $0.1) }
        let mine = Set((past.loops ?? []).map(\.id))
        return OwnWork(yesterday: count, done: days.keys.sorted(by: >).map { day in (day, days[day]!.map(\.0)) },
                       next: (all.flows ?? []).filter { mine.contains($0.id) && $0.enabled != false && $0.triggerType == "schedule" })
    }
}

/// What it is on now, what comes next, and what waits for the person.
private struct OwnWorkList: View {
    @ObservedObject var work: KeptLoad<OwnWork>
    let doing: [NeedsYou.WorkRow]
    @ObservedObject private var needs = NeedsYou.shared

    private var queued: [NeedsYou.WorkRow] { needs.workingOwn.filter { $0.status == "queued" } }

    var body: some View {
        if let problem = needs.problem, !needs.loaded { NILoadFailed(message: problem) { Task { await needs.refresh() } } }
        else if !needs.loaded { ProgressView().tint(NI.quiet).frame(maxWidth: .infinity).padding(.top, 40) }
        else {
            NIListHead("On it now", count: doing.count)
            ForEach(doing) { job in row(job) { iOSAgentOrb(status: .working, size: 20) } }
            if doing.isEmpty { Text("Nothing. Say it or type it below, and it starts.").ni(.body).foregroundStyle(NI.quiet).padding(.vertical, 8) }
            BrowserCard()
            let flows = work.value?.next ?? []
            if !queued.isEmpty || !flows.isEmpty {
                NIListHead("Next", count: queued.count + flows.count)
                ForEach(queued) { job in row(job, detail: "Starts next") { NIIcon("clock", size: 21).foregroundStyle(NI.quiet) } }
                ForEach(flows) { flow in
                    Button { AppRouter.shared.open(.agents(.flow(id: flow.id))) } label: {
                        NIRow(title: flow.name, detail: Text(flow.when)) { NIIcon("repeat", size: 21).foregroundStyle(NI.quiet) }
                    }
                    .buttonStyle(.niPress)
                }
            }
            if needs.count > 0 {
                NIListHead("Waiting for you", count: needs.count)
                Button { AppRouter.shared.go(to: .todo) } label: {
                    NIRow(title: needs.items.prefix(3).map(\.title).joined(separator: ", "), detail: Text(NIBar.used == .agent ? "They’re on \(OwnAgent.shared.name)’s page" : "They’re on To do"), lead: { iOSAgentOrb(status: .needs, size: 28) }) { NIChevron() }
                }
                .buttonStyle(.niPress)
            }
        }
    }

    private func row(_ job: NeedsYou.WorkRow, detail: String? = nil, @ViewBuilder lead: () -> some View) -> some View {
        Button { AppRouter.shared.open(.todo(.work(id: job.id))) } label: { NIRow(title: job.title ?? "A job", detail: (detail ?? job.currentStep).map(Text.init), lead: lead) }.buttonStyle(.niPress)
    }
}

/// What it did, by day, newest first. The server keeps two weeks of it.
private struct OwnDoneList: View {
    @ObservedObject var work: KeptLoad<OwnWork>

    var body: some View {
        KeptContent(work) { past in
            if past.done.isEmpty { NIEmpty(title: "Nothing in the last two weeks.", detail: "What gets done shows here.") }
            LazyVStack(alignment: .leading, spacing: 0) {
                ForEach(past.done, id: \.day) { day, jobs in
                    NIListHead(name(day), count: jobs.count)
                    ForEach(jobs) { job in
                        Button { AppRouter.shared.open(.todo(.work(id: job.id))) } label: {
                            NIRow(title: job.title ?? "A job", detail: job.resultSummary.flatMap { $0.isEmpty ? nil : Text($0) }, lead: { NIIcon(job.icon, size: 21).foregroundStyle(NI.quiet) }) {
                                if let at = AppAPI.date(job.finishedAt) { Text(at.formatted(date: .omitted, time: .shortened)).monospacedDigit() }
                            }
                        }
                        .buttonStyle(.niPress)
                    }
                }
            }
        }
    }

    private func name(_ day: Date) -> String {
        if Calendar.current.isDateInToday(day) { return "Today" }
        if Calendar.current.isDateInYesterday(day) { return "Yesterday" }
        return day.formatted(.dateTime.weekday(.wide).month(.wide).day())
    }
}

/// What it remembers, in two lists, each line with a way to forget it.
struct AgentNotes: View {
    @ObservedObject var load: KeptLoad<[Remembered]>
    @ObservedObject private var own = OwnAgent.shared

    var body: some View {
        KeptContent(load) { things in
            if things.isEmpty { NIEmpty(title: "Nothing yet.", detail: "Tell \(own.name) what to remember, and it shows here.") }
            section("About the shop", things.filter { !$0.isMine })
            section("About you", things.filter(\.isMine))
        }
    }

    @ViewBuilder private func section(_ title: String, _ things: [Remembered]) -> some View {
        if !things.isEmpty {
            NIListHead(title, count: things.count)
            ForEach(things) { thing in
                HStack(spacing: 0) {
                    NIRow(title: thing.text, detail: thing.from.isEmpty ? nil : Text(thing.from), line: false)
                    Button("Forget") { forget(thing) }
                        .font(.ni(13)).foregroundStyle(NI.quiet)
                        .padding(.leading, 14).frame(minHeight: 44).contentShape(Rectangle())
                        .accessibilityLabel("Forget: \(thing.text)")
                }
                .overlay(alignment: .bottom) { NI.line.frame(height: 1) }
            }
        }
    }

    private func forget(_ thing: Remembered) {
        let before = load.value
        load.value?.removeAll { $0.id == thing.id }
        Task {
            do {
                try await AgentsAPI.forget(thing)
                Toasts.shared.show("Forgotten") {
                    do { try await AgentsAPI.remember(thing) } catch { Toasts.shared.show(AppAPI.words(error)) }
                    await load.refresh()
                }
            } catch {
                load.value = before
                Toasts.shared.show(AppAPI.words(error))
            }
        }
    }
}
