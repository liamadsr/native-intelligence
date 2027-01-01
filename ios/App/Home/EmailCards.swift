import SwiftUI

/// A message the agent wrote, in the chat. Send holds it a minute, so it can be taken back.
struct EmailCardView: View {
    let original: EmailDraftCard
    var head: String?
    var addressed = true
    /// After Send was pressed and the server took it.
    var sent: () -> Void = {}

    var body: some View {
        // One the website knows is read again, so the card always has what would really be sent.
        if let row = original.rowID { HeldCard(held: WaitingDrafts.shared.held(row), row: row, original: original, head: head, addressed: addressed, sent: sent) }
        else { DraftCard(original: original, head: head, addressed: addressed, was: original.was, sent: sent) { await CardActions.shared.send(original) } }
    }
}

/// A draft by its lasting id.
private struct HeldCard: View {
    @ObservedObject var held: HeldDraft
    let row: String
    var original: EmailDraftCard?
    var head: String?
    var addressed = true
    var sent: () -> Void = {}

    /// The change is only known for the words it was made in.
    private var was: EmailDraftCard.Words? {
        guard let original, let card = shown, card.body == original.body, card.subject == original.subject else { return nil }
        return original.was
    }

    /// What the website has, once it was read for this very card. A change the agent just made isn't in what was read before.
    private var shown: EmailDraftCard? { original == nil || held.confirmed == original ? held.card ?? original : original }

    var body: some View {
        Group {
            if let card = shown {
                if held.gone, CardActions.shared.state(of: card) == .waiting { GoneCard(draft: card) }
                else {
                    DraftCard(original: card, head: head, addressed: addressed, was: was, from: held.from?.accountEmail, sent: sent) {
                        // Only what is on the card goes: if the website has other words by now, it says so and shows them.
                        if let original, held.confirmed != original {
                            await held.confirm(original)
                            guard held.confirmed == original else { return held.problem ?? "This draft was sent or put away." }
                        }
                        return await held.send(card) ? nil : ""
                    }
                }
            } else if let problem = held.problem {
                NICardFrame { NILoadFailed(message: problem) { Task { await held.load(row, name: nil) } } }
            } else if !held.gone {
                NICardFrame { NICardHead(section: .mail, text: "Email"); ProgressView().frame(maxWidth: .infinity).padding(.vertical, 24) }
            }
        }
        .task(id: original) {
            if let original { await held.confirm(original) } else if held.card == nil { await held.load(row, name: nil) }
        }
    }
}

/// The drafts that already wait: one of them open, and a line for the next.
struct WaitingDraftsCard: View {
    let refs: [DraftRef]
    /// The agent's words beside them, which say which one is meant.
    let words: String
    @ObservedObject private var drafts = WaitingDrafts.shared
    @ObservedObject private var actions = CardActions.shared

    private var line: WaitingDrafts.Line { drafts.line(refs, words) }

    var body: some View {
        let line = line
        VStack(alignment: .leading, spacing: 12) {
            if !drafts.isRead(refs) {
                NICardFrame { NICardHead(section: .mail, text: "Email"); ProgressView().frame(maxWidth: .infinity).padding(.vertical, 24) }
            }
            if let failed = refs.lazy.map({ drafts.held($0.id) }).first(where: { $0.card == nil && !$0.gone })?.problem, drafts.isRead(refs) {
                NICardFrame { NILoadFailed(message: failed) { Task { await drafts.load(refs) } } }
            }
            ForEach(line.away, id: \.self) { HeldCard(held: drafts.held($0), row: $0) }
            if let now = line.now { HeldCard(held: drafts.held(now), row: now).id(now) }
            if let next = line.next, let card = drafts.held(next).card {
                Button { withAnimation(.snappy) { drafts.show(next, in: refs) } } label: {
                    HStack(spacing: 10) {
                        NIIcon("mail", size: 18)
                        Text("Next: \(card.isReply ? "the reply" : "the email") to \(card.toName)").font(.ni(15, .medium))
                            .multilineTextAlignment(.leading).frame(maxWidth: .infinity, alignment: .leading)
                        NIChevron()
                    }
                    .foregroundStyle(NI.foreground)
                    .padding(.horizontal, 6)
                    .frame(minHeight: 48)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.niPress)
            }
        }
        .task(id: refs) { await drafts.load(refs) }
    }
}

/// Drafts read by their lasting ids, and which one of a list is open.
@MainActor
final class WaitingDrafts: ObservableObject {
    static let shared = WaitingDrafts()
    private var all: [String: HeldDraft] = [:]
    /// Which of a list the person chose to see.
    @Published private var chosen: [String: String] = [:]
    /// Which have been read, so a list is ordered once all of it is known.
    @Published private var read: Set<String> = []

    /// Sent or put away from here; the one that is open; the one after it.
    struct Line {
        var away: [String] = []
        var now: String?
        var next: String?
        /// Whether the agent's words, or the person, chose the open one.
        var sure = false
    }

    private init() {}

    func held(_ row: String) -> HeldDraft {
        if let held = all[row] { return held }
        let held = HeldDraft()
        all[row] = held
        return held
    }

    /// Something about a draft is known now that wasn't.
    func changed() { objectWillChange.send() }

    /// Reads one again, if it is on a card.
    func reload(_ row: String) async {
        guard let held = all[row] else { return }
        await held.load(row, name: held.card?.to.first.flatMap { EmailDraftCard.split($0).name })
        changed()
    }

    /// Goes up when drafts have been read, and when another one is opened.
    var reads: Int { read.count + chosen.count }

    func isRead(_ refs: [DraftRef]) -> Bool { refs.allSatisfy { read.contains($0.id) } }

    func load(_ refs: [DraftRef]) async {
        await withTaskGroup(of: Void.self) { group in
            for ref in refs { group.addTask { await self.held(ref.id).load(ref.id, name: nil) } }
        }
        guard !Task.isCancelled else { return }
        read.formUnion(refs.map(\.id))
    }

    func show(_ row: String, in refs: [DraftRef]) { chosen[Self.key(refs)] = row }

    func line(_ refs: [DraftRef], _ words: String) -> Line {
        guard isRead(refs) else { return Line() }
        var line = Line()
        var open: [(row: String, card: EmailDraftCard)] = []
        for ref in refs {
            guard let card = held(ref.id).card else { continue }
            if CardActions.shared.state(of: card) != .waiting { line.away.append(ref.id) } else if !held(ref.id).gone { open.append((ref.id, card)) }
        }
        guard !open.isEmpty else { return line }
        let (order, named) = DraftsNamed.order(open.map(\.card), by: words)
        let rows = order.map { open[$0].row }
        let picked = chosen[Self.key(refs)].flatMap { rows.firstIndex(of: $0) }
        let at = picked ?? 0
        line.now = rows[at]
        line.next = rows.count > 1 ? rows[(at + 1) % rows.count] : nil
        // Once one of them went, "send it" said again may mean that one still.
        line.sure = picked != nil || (line.away.isEmpty && (named > 0 || (rows.count == 1 && refs.count == 1)))
        return line
    }

    /// The draft "send it" would mean for a list: only the one that was named or chosen.
    func meant(_ refs: [DraftRef], _ words: String) -> EmailDraftCard? {
        let line = line(refs, words)
        guard line.sure, let now = line.now else { return nil }
        return held(now).card
    }

    func forget() {
        all = [:]
        chosen = [:]
        read = []
    }

    private static func key(_ refs: [DraftRef]) -> String { refs.map(\.id).joined(separator: ",") }
}

/// A draft that was sent or thrown away somewhere else. It has no Send.
private struct GoneCard: View {
    let draft: EmailDraftCard
    var body: some View { NIFold(icon: "check", title: "No longer a draft", detail: draft.subject) }
}

/// The card with its two buttons, and what becomes of it after Send.
private struct DraftCard: View {
    let original: EmailDraftCard
    var head: String?
    var addressed = true
    var was: EmailDraftCard.Words?
    var from: String?
    var sent: () -> Void = {}
    /// Sends it. What went wrong, or nil; empty when it was already said.
    let send: () async -> String?
    @ObservedObject private var actions = CardActions.shared
    @ObservedObject private var facts = DraftFacts.shared
    @State private var why: SendByVoice.Reason?
    @State private var editing = false
    @State private var sending = false

    private var draft: EmailDraftCard { actions.shown(original) }
    /// Without its conversation or the website's id, there is nothing to send it by.
    private var reachable: Bool { original.rowID != nil || !original.threadID.isEmpty }
    /// The agent's change, until the person changes it again or takes it back.
    private var changed: EmailDraftCard.Words? { draft.body == original.body && draft.subject == original.subject ? was : nil }

    var body: some View {
        switch actions.state(of: original) {
        case .waiting: if facts.of(original)?.gone == true { GoneCard(draft: draft) } else { open }
        case .going(_, let at):
            TimelineView(.periodic(from: .now, by: 1)) { time in
                NIFold(icon: "check", title: "Going to \(draft.toName)", detail: time.date < at ? "Undo until \(at.formatted(date: .omitted, time: .shortened))" : draft.subject)
                    .overlay(alignment: .trailing) {
                        if time.date < at {
                            Button("Undo") { Task { await actions.undo(original) } }
                                .font(.ni(15, .semibold)).foregroundStyle(NI.foreground).frame(minHeight: 44).padding(.trailing, 16)
                        }
                    }
            }
            .task { await actions.settle(original) }
        case .sent(let at): NIFold(icon: "check", title: "Sent to \(draft.toName)", detail: at.formatted(date: .omitted, time: .shortened))
        case .discarded: NIFold(icon: "trash-2", title: "Put away", detail: draft.subject)
        }
    }

    private var open: some View {
        EmailPaper(draft: draft, head: head, from: from, was: changed, addressed: addressed) {
            HStack(spacing: 8) {
                if let changed {
                    Button("Undo") { actions.edit(draft.saying(changed.subject, changed.body)) }.buttonStyle(.niCard(.second)).accessibilityHint("Brings the words from before back")
                } else { Button("Edit") { editing = true }.buttonStyle(.niCard(.second)) }
                Button("Send") {
                    Task {
                        sending = true
                        defer { sending = false }
                        if let problem = await send() { if !problem.isEmpty { Toasts.shared.show(problem) } }
                        else if actions.state(of: original) != .waiting { sent() }
                    }
                }
                .buttonStyle(.niCard(.primary))
                .disabled(sending || actions.busy.contains(original.key) || draft.to.isEmpty || !reachable)
            }
            .padding(.top, 14)
            if !reachable { Text("I can’t send this one from here. It’s in your drafts, in Mail.").ni(.small).foregroundStyle(NI.quiet).padding(.top, 12) }
            else if let why { PressWhy(reason: why) }
        }
        .task(id: Checked(draft: draft, files: facts.of(original)?.files)) { why = await actions.needsPress(original) }
        .sheet(isPresented: $editing) { DraftEditor(draft: draft) }
    }

    /// What the check depends on: what is attached is known a moment later than the words.
    private struct Checked: Equatable { let draft: EmailDraftCard; let files: [String]? }
}
