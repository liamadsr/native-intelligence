import SwiftUI

/// One thing that needs the person. The work is done when it opens; what is left is a yes, a choice or a word.
struct NeedsPage: View {
    let id: String
    @ObservedObject private var needs = NeedsYou.shared
    @ObservedObject private var asked = AskAnywhere.shared
    @ObservedObject private var actions = CardActions.shared
    @StateObject private var draft = HeldDraft()
    /// Kept, so the page doesn't empty while its answer is on the way.
    @State private var item: NeedItem?
    @State private var place: (at: Int, of: Int)?
    @State private var facts: NeedFacts?
    /// The capture it came from.
    @State private var source: Note?
    @State private var job: JobAnswer?
    @State private var problem: String?
    @State private var busy = false
    @State private var editing = false
    @State private var paying = false
    @State private var picked: [Int: String] = [:]
    /// The email a yes had written, when the card itself holds none yet.
    @State private var wrote: String?

    private var draftID: String? { wrote ?? item?.draftID }
    private var spends: Bool { item.flatMap { item in facts?.costsMoney(item) } ?? false }
    private var asker: String { needs.name(of: job?.item.aiTeamMemberId) }

    var body: some View {
        Group {
            if item?.kind == "approval" {
                NIPage("", ask: ask) { next } content: { approval }
            } else if item != nil {
                PageWithButtons(title: counter, ask: ask) { next } buttons: { pair } content: { page }
            } else {
                NIPage("") {
                    if needs.loaded { NIEmpty(title: "This one is settled", detail: "Nothing is left to do here.") }
                    else if let problem = needs.problem { NILoadFailed(message: problem) { Task { await needs.refresh() } } }
                    else { ProgressView().frame(maxWidth: .infinity).padding(.top, 40) }
                }
            }
        }
        .task {
            if !needs.loaded { await needs.refresh() }
            find()
            await load()
            #if DEBUG
            if previewOpens("PhFace") { paying = true }
            #endif
        }
        .onChange(of: needs.items) { find() }
        .onChange(of: asked.answer) { previous, now in
            // The agent may have changed it while the answer was up.
            if previous != nil, now == nil { Task { await load() } }
        }
        .sheet(isPresented: $editing) { if let card = draft.card { DraftEditor(draft: actions.shown(card)) } }
        .sheet(isPresented: $paying) { FaceSheet(title: price) { await answer(.accept, done: "Done. It ran once.") } }
    }

    private var counter: String { place.map { "\($0.at) of \($0.of)" } ?? "" }

    @ViewBuilder private var next: some View {
        if needs.items.contains(where: { $0.id != id }) {
            NIRoundButton(icon: "chevron-right", label: "Next one", action: goOn)
        }
    }

    private var ask: NIAsk {
        let what = item.map { "\($0.title) (\($0.source.called) \($0.draftRow ?? $0.id)\(draftID.map { ", email draft \($0)" } ?? ""))" } ?? id
        let context = "The person is looking at something that needs them: \(what)"
        switch item?.kind {
        case "draft_email": return NIAsk(placeholder: "What should change?", context: context)
        case "needs_input" where questions.count == 1 && job?.runID != nil:
            return NIAsk(placeholder: "Or say it yourself", context: context, submit: { words in await respond([words]) })
        case "question": return NIAsk(placeholder: "Answer, or ask", context: context)
        default: return NIAsk(placeholder: "Ask, or change it", context: context)
        }
    }

    // MARK: - What it is

    @ViewBuilder private var page: some View {
        if let item {
            Text(item.title).ni(.title).accessibilityAddTraits(.isHeader)
            if let detail = item.detail { Text(detail).ni(.sub).foregroundStyle(NI.quiet).padding(.top, 4) }
            if let problem { NILoadFailed(message: problem) { Task { await load() } } }
            switch item.kind {
            case "draft_email": email
            case "needs_input", "needs_review": jobDetails
            default:
                if let post = facts?.post { NICardFrame { Text(post).ni(.body).textSelection(.enabled) }.padding(.top, 18) }
                if let more = facts?.words("description"), more != item.detail { Text(more).ni(.body).padding(.top, 16) }
            }
            origin
        }
    }

    @ViewBuilder private var email: some View {
        if let card = draft.card, draft.written {
            MailWords(draft: actions.shown(card), from: draft.from?.accountEmail).padding(.top, 18)
        } else if draftID != nil, draft.problem == nil, draft.card == nil {
            ProgressView().frame(maxWidth: .infinity).padding(.top, 40)
        } else if let problem = draft.problem {
            NILoadFailed(message: problem) { Task { await load() } }
        } else if busy {
            Text("\(needs.agentCalled) is writing it").ni(.body).foregroundStyle(NI.quiet).padding(.top, 18)
        } else {
            Text("It isn’t written yet. You see it before it goes.").ni(.body).padding(.top, 18)
        }
    }

    private var sourceID: UUID? { facts?.captureID ?? job?.item.source?.captureId.flatMap(UUID.init(uuidString:)) }

    /// "Nora, wedding flowers. Yesterday, 38 min.", or what the card itself knows of it.
    private func whence(_ id: UUID) -> String? {
        guard let capture = source, capture.id == id else { return facts?.captureTitle ?? facts?.quote }
        let when = [CapturesRules.head(CaptureStore.day(capture)), CapturesRules.length(capture.durationSeconds)].compactMap { $0 }.joined(separator: ", ")
        return "\(capture.title). \(when)."
    }

    /// The meeting it came from.
    @ViewBuilder private var origin: some View {
        if let capture = sourceID {
            Button { AppRouter.shared.open(.captures(.capture(id: capture))) } label: {
                NIRow(title: "Where it came from", detail: whence(capture).map(Text.init),
                      lead: { NIIcon("audio-lines", size: 20).foregroundStyle(NI.Ink.indigo) }) { NIChevron() }
            }
            .buttonStyle(.niPress)
            .padding(.top, 8)
        }
    }

    // MARK: - A job that asks, or is finished

    private var questions: [JobAnswer.Question] { item?.kind == "needs_input" ? job?.item.needs?.questions ?? [] : [] }
    /// One question with two short answers goes on the two buttons.
    private var two: [String]? {
        guard questions.count == 1, let labels = questions[0].options?.compactMap(\.label), labels.count == 2 else { return nil }
        return labels
    }

    @ViewBuilder private var jobDetails: some View {
        if let job {
            ForEach(Array(questions.enumerated()), id: \.offset) { index, question in
                if let words = question.question { Text(words).ni(.body).padding(.top, 16) }
                if two == nil {
                    ForEach(Array((question.options ?? []).enumerated()), id: \.offset) { _, option in
                        if let label = option.label {
                            Button { picked[index] = label } label: {
                                NIRow(title: label, detail: option.description.map(Text.init), minHeight: 56) {
                                    if picked[index] == label { NIIcon("check", size: 20).foregroundStyle(NI.foreground) }
                                }
                            }
                            .buttonStyle(.niPress)
                            .accessibilityAddTraits(picked[index] == label ? .isSelected : [])
                        }
                    }
                }
            }
            if item?.kind == "needs_review" { JobResult(job: job) }
            Button { AppRouter.shared.open(.todo(.work(id: id))) } label: {
                NIRow(title: "What \(asker) did", lead: { NIIcon("list-checks", size: 20) }) { NIChevron() }
            }
            .buttonStyle(.niPress)
            .padding(.top, 8)
        } else if problem == nil {
            ProgressView().frame(maxWidth: .infinity).padding(.top, 40)
        }
    }

    // MARK: - A step held for a yes

    @ViewBuilder private var approval: some View {
        if let item {
            HStack(spacing: 18) {
                iOSAgentOrb(status: .needs, size: 40)
                Text("\(needs.agentCalled) \(spends ? "found it" : "asks first")").ni(.sub).foregroundStyle(NI.quiet)
            }
            .padding(.bottom, 12)
            Text(item.title).ni(.title).accessibilityAddTraits(.isHeader)
            if let problem { NILoadFailed(message: problem) { Task { await load() } } }
            if let facts {
                NICardFrame {
                    Text(facts.words("display_text") ?? item.detail ?? "It waits for your yes.").ni(.card)
                    if let more = facts.words("description") ?? (facts.words("display_text") == nil ? nil : item.detail) {
                        Text(more).ni(.sub).foregroundStyle(NI.quiet).padding(.top, 2)
                    }
                    if facts.lines.isEmpty {
                        ForEach(Array(facts.fields.enumerated()), id: \.offset) { _, field in NIPair(field.name, field.value) }
                    } else {
                        ForEach(Array(facts.lines.enumerated()), id: \.offset) { _, line in
                            NIRow(title: line.name, minHeight: 56, trail: { if let price = line.price { Text(price) } })
                        }
                    }
                    HStack(spacing: 8) {
                        Button(spends ? "Not this one" : "No") { Task { await answer(.dismiss, done: "It won’t happen") } }.buttonStyle(.niCard(.second))
                        Button(spends ? TodoRules.spendingVerb(facts.texts(item), tool: facts.tool) : "Yes") {
                            if spends { paying = true } else { Task { await answer(.accept, done: "Done. It ran once.") } }
                        }
                        .buttonStyle(.niCard(.primary))
                    }
                    .disabled(busy)
                    .padding(.top, 14)
                }
                .padding(.top, 18)
            } else if problem == nil {
                ProgressView().frame(maxWidth: .infinity).padding(.top, 40)
            }
            origin
        }
    }

    private var price: String {
        guard let item, let facts else { return "" }
        let texts = [facts.words("display_text"), item.title, item.detail, facts.words("description")].compactMap { $0 }
        guard let amount = texts.lazy.compactMap(TodoRules.amount).first else { return item.title }
        for key in ["merchant", "vendor", "store", "seller", "payee"] {
            if let who = (facts.payload["input"] as? [String: Any])?[key] as? String { return "\(amount) to \(who)" }
        }
        return "\(amount), \(item.title)"
    }

    // MARK: - The two buttons

    @ViewBuilder private var pair: some View {
        Group {
            switch item?.kind {
            case "draft_email":
                if draft.written {
                    Button("Edit") { editing = true }.buttonStyle(.niSecond)
                    Button("Send") { Task { await send() } }.buttonStyle(.niPrimary).disabled(draft.sending)
                } else {
                    Button("Leave it") { Task { await answer(.dismiss, done: "Left out") } }.buttonStyle(.niSecond)
                    Button("Write it") { Task { await write() } }.buttonStyle(.niPrimary)
                }
            case "needs_input":
                if let two {
                    Button(two[0]) { Task { _ = await respond([two[0]]) } }.buttonStyle(.niSecond)
                    Button(two[1]) { Task { _ = await respond([two[1]]) } }.buttonStyle(.niPrimary)
                } else if questions.contains(where: { !($0.options ?? []).isEmpty }) {
                    Button("Answer") { Task { _ = await respond(questions.indices.map { picked[$0] ?? "" }) } }
                        .buttonStyle(.niPrimary)
                        .disabled(questions.indices.contains { picked[$0] == nil })
                } else {
                    Button("Answer") { AskDrafts.shared.offered = "" }.buttonStyle(.niPrimary)
                }
            case "needs_review":
                Button("Looks good") { Task { await review() } }.buttonStyle(.niPrimary).disabled(job == nil)
            case "work_proposal":
                Button("Leave it") { Task { await answer(.dismiss, done: "Left out") } }.buttonStyle(.niSecond)
                Button("Start it") { Task { await answer(.start, done: "\(needs.agentCalled) is on it") } }.buttonStyle(.niPrimary)
            case "question":
                Button("It’s settled") { Task { await answer(.accept, done: "Settled") } }.buttonStyle(.niSecond)
                Button("Answer") { AskDrafts.shared.offered = "" }.buttonStyle(.niPrimary)
            default:
                Button("Leave it") { Task { await answer(.dismiss, done: "Left out") } }.buttonStyle(.niSecond)
                Button("Yes, do it") { Task { await answer(.accept, done: "Done") } }.buttonStyle(.niPrimary)
            }
        }
        .disabled(busy)
    }

    // MARK: - Doing it

    private func find() {
        guard let at = needs.items.firstIndex(where: { $0.id == id }) else { return }
        item = needs.items[at]
        place = (at + 1, needs.items.count)
    }

    private func load() async {
        guard let item else { return }
        do {
            if item.source == .work { job = try await JobAnswer.load(item.id) } else if item.source == .card, wrote == nil, !needs.isKept(item.id) {
                guard let now = try await NeedFacts.card(item.id) else {
                    // Answered somewhere else since.
                    needs.drop(item.id)
                    self.item = nil
                    return
                }
                facts = now
            }
            problem = nil
        } catch is CancellationError { return } catch { problem = AppAPI.words(error) }
        if let draftID { await draft.load(draftID, name: item.to) }
        if let sourceID { source = await CaptureStore.shared.capture(sourceID) }
    }

    /// On to the one after this, or back to the list when it was the last.
    private func goOn() {
        guard AppRouter.shared.path.last == .todo(.needs(id: id)) else { return }
        let others = needs.items
        let at = others.firstIndex { $0.id == id }
        let following = at.map { others.indices.contains($0 + 1) ? others[$0 + 1] : others.first { $0.id != id } } ?? others[safe: (place?.at ?? 1) - 1] ?? others.first
        if let following { AppRouter.shared.path[AppRouter.shared.path.count - 1] = .todo(.needs(id: following.id)) } else { AppRouter.shared.back() }
    }

    private func answer(_ answer: NeedsYou.Answer, done: String) async {
        guard !busy else { return }
        busy = true
        defer { busy = false }
        // Its card is settled already: only this phone still holds it.
        if needs.isKept(id), answer == .dismiss {
            needs.drop(id)
            Toasts.shared.show(done)
            return goOn()
        }
        do {
            if let row = item?.draftRow, answer == .dismiss { try await needs.leaveOut(draft: row, id: id) } else { try await needs.answer(id, answer) }
            Toasts.shared.show(done)
            goOn()
            await needs.refresh()
        } catch { Toasts.shared.show(AppAPI.words(error)) }
    }

    /// The yes that has the email written. Nothing is sent by it.
    private func write() async {
        struct Written: Decodable { let draftId: String?; let entityId: String? }
        guard !busy else { return }
        busy = true
        defer { busy = false }
        do {
            let answer: Written = try await AppAPI.call("PATCH", "/api/account/attention-items", body: ["id": id, "action": "accept"])
            guard let made = answer.draftId ?? answer.entityId else { return Toasts.shared.show("It couldn’t be written. Try again.") }
            wrote = made
            if let item { needs.keep(item, draft: made) }
            await draft.load(made, name: item?.to)
        } catch { Toasts.shared.show(AppAPI.words(error)) }
    }

    private func send() async {
        if let item, let draftID {
            draft.takenBack = {
                // One without a card is on the website's list again by itself.
                if item.source == .draft { Task { await NeedsYou.shared.refresh() } } else { NeedsYou.shared.keep(item, draft: draftID) }
            }
        }
        let settled = wrote != nil || item?.source == .draft || needs.isKept(id)
        guard await draft.send() else { return }
        // The card has done its work. One the website still holds is put away there too.
        if !settled { try? await needs.answer(id, .dismiss) }
        needs.drop(id)
        goOn()
    }

    private func respond(_ answers: [String]) async -> Bool {
        guard let run = job?.runID, !busy else { Toasts.shared.show("This job can’t take an answer now."); return false }
        busy = true
        defer { busy = false }
        do {
            let body = zip(questions, answers).map { ["question": $0.question ?? "", "answer": $1] }
            let _: AppAPI.Done = try await AppAPI.call("POST", "/api/account/agent-runs/\(AppAPI.segment(run))/respond", body: ["answers": body])
            needs.drop(id)
            Toasts.shared.show("\(asker) goes on")
            goOn()
            return true
        } catch { Toasts.shared.show(AppAPI.words(error)); return false }
    }

    private func review() async {
        busy = true
        defer { busy = false }
        do {
            let _: AppAPI.Done = try await AppAPI.call("PATCH", "/api/account/activity/\(AppAPI.segment(id))", body: ["action": "reviewed"])
            needs.drop(id)
            goOn()
        } catch { Toasts.shared.show(AppAPI.words(error)) }
    }
}

private extension Array {
    subscript(safe index: Int) -> Element? { indices.contains(index) ? self[index] : nil }
}

/// An email as it will go: its subject, who gets it, and the words.
struct MailWords: View {
    let draft: EmailDraftCard
    var from: String?

    var body: some View {
        NICardFrame {
            NICardHead(section: .mail, text: draft.isReply ? "Reply" : "Email")
            if !draft.subject.isEmpty { Text(draft.subject).ni(.card).padding(.top, 2) }
            Rectangle().fill(NI.line).frame(height: 1).padding(.top, 10)
            line("To", draft.to)
            if !draft.cc.isEmpty { line("Copy to", draft.cc) }
            if let from { line("From", [from]) }
            Text(draft.body).ni(.body).textSelection(.enabled).padding(.top, 12)
        }
    }

    @ViewBuilder private func line(_ name: String, _ people: [String]) -> some View {
        let who = people.map { let who = EmailDraftCard.split($0); return who.name.map { "\($0), \(who.address)" } ?? who.address }.joined(separator: "; ")
        Text("\(Text(name + "  ").foregroundStyle(NI.quiet))\(who.isEmpty ? "Nobody yet" : who)").ni(.small).padding(.vertical, 9)
        Rectangle().fill(NI.line).frame(height: 1)
    }
}
