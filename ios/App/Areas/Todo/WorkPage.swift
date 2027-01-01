import SwiftUI

/// Something an agent is on, step by step, or has finished.
struct WorkPage: View {
    let id: String
    @ObservedObject private var needs = NeedsYou.shared
    @State private var job: JobAnswer?
    @State private var problem: String?
    @State private var more = false

    private var agent: String { needs.name(of: job?.item.aiTeamMemberId) }
    private var live: Bool { ["queued", "running", "waiting_on_child", "needs_input"].contains(job?.item.status ?? "") }

    var body: some View {
        NIPage("", ask: ask, refresh: load) {
            if live { NIRoundButton(icon: "ellipsis", label: "More") { more = true } }
        } content: {
            if let job { page(job) }
            else if let problem { NILoadFailed(message: problem) { Task { await load() } } }
            else { ProgressView().frame(maxWidth: .infinity).padding(.top, 40) }
        }
        .task {
            if !needs.loaded { await needs.refresh() }
            await load()
            #if DEBUG
            if previewOpens("PhWorkMore") { more = true }
            #endif
            // The steps come in while it works.
            while !Task.isCancelled, live {
                try? await Task.sleep(for: .seconds(10))
                if !Task.isCancelled { await load() }
            }
        }
        .sheet(isPresented: $more) { if let job { WorkMoreSheet(job: job, agent: agent) } }
    }

    private var ask: NIAsk {
        NIAsk(placeholder: "Ask, or change it", context: "The person is looking at a job \(agent) is on: “\(job?.item.title ?? "")” (work item \(id))")
    }

    private func load() async {
        do { job = try await JobAnswer.load(id); problem = nil }
        catch is CancellationError {} catch { if job == nil { problem = AppAPI.words(error) } }
    }

    @ViewBuilder private func page(_ job: JobAnswer) -> some View {
        HStack(spacing: 18) {
            iOSAgentOrb(status: orb, size: 40)
            Text(standing).ni(.sub).foregroundStyle(NI.quiet)
        }
        .padding(.bottom, 12)
        Text(job.item.title ?? "A job").ni(.title).accessibilityAddTraits(.isHeader)
        if let began = AppAPI.date(job.item.createdAt) {
            Text("Started \(TodoRules.when(began))\(Calendar.current.isDateInToday(began) ? " at \(began.formatted(date: .omitted, time: .shortened))" : "")")
                .ni(.sub).foregroundStyle(NI.quiet).padding(.top, 4)
        }
        VStack(alignment: .leading, spacing: 0) { steps(job.item) }.padding(.top, 16)
        if let wrong = job.item.errorMessage ?? job.output?.error { Text(wrong).ni(.body).foregroundStyle(NI.Ink.red).padding(.top, 12) }
        JobResult(job: job)
        if job.item.status == "needs_input" || job.item.status == "needs_review", !AppRouter.shared.path.contains(.todo(.needs(id: id))) {
            Button(job.item.status == "needs_input" ? "Answer it" : "Look at it") { AppRouter.shared.open(.todo(.needs(id: id))) }.buttonStyle(.niPrimary).padding(.top, 18)
        }
        if let capture = job.item.source?.captureId.flatMap(UUID.init(uuidString:)) {
            Button { AppRouter.shared.open(.captures(.capture(id: capture))) } label: {
                NIRow(title: "Where it came from", detail: job.item.source?.provenance?.quote.map { Text("“\($0)”") }, lead: { NIIcon("audio-lines", size: 20).foregroundStyle(NI.Ink.indigo) }) { NIChevron() }
            }
            .buttonStyle(.niPress)
            .padding(.top, 8)
        }
    }

    private var orb: iOSAgentOrb.Status {
        switch job?.item.status {
        case "done": .done
        case "failed": .failed
        case "needs_input", "needs_review": .needs
        case "canceled", "skipped": .paused
        default: .working
        }
    }

    private var standing: String {
        switch job?.item.status {
        case "done": "\(agent) finished it"
        case "failed": "\(agent) couldn’t finish it"
        case "needs_input": "\(agent) has a question"
        case "needs_review": "\(agent) finished it, for you to look at"
        case "canceled": "Stopped"
        case "skipped": "Left out"
        case "queued": "\(agent) starts on it soon"
        default: "\(agent) is on it"
        }
    }

    /// The plan where the job has one, else what it has done so far and what it is on now.
    @ViewBuilder private func steps(_ item: JobAnswer.Item) -> some View {
        if let plan = item.plan?.steps, !plan.isEmpty {
            ForEach(Array(plan.enumerated()), id: \.offset) { _, step in
                let state = step.status ?? ""
                let now = ["in_progress", "running", "active"].contains(state) && live
                let done = ["done", "completed", "complete"].contains(state)
                WorkStepLine(text: step.text ?? "", detail: now ? item.currentStep : nil, quiet: !done && !now) { mark(done: done, now: now) }
            }
        } else {
            let past = (item.progress?.steps ?? []).suffix(12)
            ForEach(Array(past.enumerated()), id: \.offset) { index, step in
                if let text = step.text, !(live && index == past.count - 1 && text == item.currentStep) { WorkStepLine(text: text) { mark(done: true, now: false) } }
            }
            if live, item.status != "needs_input" { WorkStepLine(text: item.currentStep ?? "Working on it") { mark(done: false, now: true) } }
        }
    }

    @ViewBuilder private func mark(done: Bool, now: Bool) -> some View {
        if now { iOSAgentOrb(status: .working, size: 20) }
        else if done { NIIcon("check", size: 20).foregroundStyle(NI.Ink.green).accessibilityLabel("Done") }
        else { NIIcon("circle", size: 20).foregroundStyle(NI.quiet) }
    }
}

/// What a job made: its words, its emails and the things it can open.
struct JobResult: View {
    let job: JobAnswer

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if let words = job.output?.narrative ?? job.item.resultSummary, !words.isEmpty { ReplyWords(text: words, lead: false).padding(.top, 16) }
            ForEach(job.output?.drafts?.filter { !["sent", "dismissed", "approved"].contains($0.status ?? "") } ?? [], id: \.id) { DraftHere(id: $0.id).padding(.top, 14) }
            ForEach(Array((job.item.deliverables ?? []).filter { $0.type != "email_draft" }.enumerated()), id: \.offset) { _, made in
                if let route = made.route {
                    Button { AppRouter.shared.open(route) } label: { NIRow(title: made.label ?? "What it made", lead: { NIIcon("file-text", size: 20) }) { NIChevron() } }.buttonStyle(.niPress)
                } else if let link = made.link {
                    Link(destination: link) { NIRow(title: made.label ?? link.host() ?? "A link", lead: { NIIcon("link", size: 20) }) { NIIcon("external-link", size: 16) } }
                } else if let label = made.label {
                    NIRow(title: label, detail: Text("Open it on the website")) { NIIcon("file-text", size: 20) }
                }
            }
        }
    }
}

/// An email a job wrote, with its own two buttons.
private struct DraftHere: View {
    let id: String
    @StateObject private var draft = HeldDraft()
    @ObservedObject private var actions = CardActions.shared
    @State private var editing = false
    @State private var gone = false

    var body: some View {
        Group {
            if gone { NIFold(title: "On its way", detail: draft.card?.subject) }
            else if let card = draft.card {
                VStack(spacing: 10) {
                    EmailPaper(draft: actions.shown(card), from: draft.from?.accountEmail)
                    HStack(spacing: 8) {
                        Button("Edit") { editing = true }.buttonStyle(.niCard(.second))
                        Button("Send") { Task { gone = await draft.send() } }.buttonStyle(.niCard(.second)).disabled(draft.sending)
                    }
                }
                .sheet(isPresented: $editing) { DraftEditor(draft: actions.shown(card)) }
            } else if let problem = draft.problem { NILoadFailed(message: problem) { Task { await draft.load(id, name: nil) } } }
            else { ProgressView().frame(maxWidth: .infinity) }
        }
        .task { if draft.card == nil { await draft.load(id, name: nil) } }
    }
}

/// The three dots of a job. The website can stop one, not pause it.
struct WorkMoreSheet: View {
    let job: JobAnswer
    let agent: String
    @Environment(\.dismiss) private var dismiss
    @State private var busy = false

    private var todoID: String? { job.item.source?.actionId }

    var body: some View {
        NISheet {
            if todoID != nil { NISheetRow(icon: "hand", title: "Do it myself") { Task { await stop(mine: true) } } }
            NISheetRow(icon: "x", title: "Stop") { Task { await stop(mine: false) } }
        }
        .disabled(busy)
    }

    private func stop(mine: Bool) async {
        guard !busy else { return }
        guard let run = job.runID else { Toasts.shared.show("This job can’t be stopped from the phone."); return dismiss() }
        busy = true
        defer { busy = false }
        do {
            let _: AppAPI.Done = try await AppAPI.call("POST", "/api/account/agent-runs/\(AppAPI.segment(run))/cancel")
            if mine, let todoID {
                let _: AppAPI.Done = try await AppAPI.call("PATCH", "/api/account/actions/\(AppAPI.segment(todoID))", body: ["assignee_ai_member_id": NSNull()])
            }
            dismiss()
            AppRouter.shared.back()
            Toasts.shared.show(mine ? "It’s yours now" : "Stopped")
        } catch let error as EveHTTPError where error.status == 409 {
            dismiss()
            Toasts.shared.show("\(agent) has already finished it.")
        } catch { Toasts.shared.show(AppAPI.words(error)) }
        await NeedsYou.shared.refresh()
        await MyTodos.shared.refresh()
    }
}
