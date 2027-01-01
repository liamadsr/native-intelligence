import SwiftUI

/// An email as it will go, the same wherever it is shown: what it answers, the mailbox it goes from,
/// who gets it, what is attached, and the words.
struct EmailPaper<Foot: View>: View {
    let draft: EmailDraftCard
    var head: String?
    /// The mailbox it goes from, where the conversation can't say.
    var from: String?
    /// What it said before the agent's change, to mark what is new.
    var was: EmailDraftCard.Words?
    /// Whether it says what it is about and who it is to. A reply under what it answers doesn't.
    var addressed = true
    @ViewBuilder var foot: Foot
    @ObservedObject private var facts = DraftFacts.shared

    private var known: DraftFacts.Facts? { facts.of(draft) }

    var body: some View {
        NICardFrame {
            NICardHead(section: .mail, text: head ?? (draft.isReply ? "Reply" : "Email"))
            if addressed {
                if !draft.subject.isEmpty { Text(draft.subject).ni(.card).padding(.top, 2) }
                if let answered = known?.answered { AnsweredBox(answered: answered, thread: draft.threadID) }
                NI.line.frame(height: 1).padding(.top, 10)
                if let from = known?.from ?? from { row("From", from) }
                line("To", draft.to, empty: "Nobody yet")
                line("Cc", draft.cc)
                line("Bcc", draft.bcc.isEmpty ? known?.bcc ?? [] : draft.bcc)
                if let files = known?.files, !files.isEmpty { row("With", files.joined(separator: ", ")) }
            }
            words.padding(.top, addressed ? 12 : 0)
            foot
        }
        .task(id: draft.draftID) { await facts.load(draft) }
    }

    @ViewBuilder private var words: some View {
        if let was {
            ChangedWords.runs(from: was.body, to: draft.body)
                .reduce(Text("")) { $1.new ? Text("\($0)\(Text($1.text).customAttribute(NewWords()))") : Text("\($0)\($1.text)") }
                .ni(.body)
                .textRenderer(NewWordsRenderer())
                .accessibilityLabel(draft.body)
        } else { Text(draft.body).ni(.body).textSelection(.enabled) }
    }

    @ViewBuilder private func line(_ name: String, _ people: [String], empty: String? = nil) -> some View {
        if !people.isEmpty {
            row(name, people.map { person in
                let who = EmailDraftCard.split(person)
                let called = who.name ?? known?.names[who.address.lowercased()]
                return called.map { "\($0), \(who.address)" } ?? who.address
            }.joined(separator: "; "))
        } else if let empty { row(name, empty) }
    }

    @ViewBuilder private func row(_ name: String, _ words: String) -> some View {
        Text("\(Text(name + "  ").foregroundStyle(NI.quiet))\(words)").ni(.small).padding(.vertical, 9)
        NI.line.frame(height: 1)
    }
}

extension EmailPaper where Foot == EmptyView {
    init(draft: EmailDraftCard, from: String? = nil) { self.init(draft: draft, from: from) { EmptyView() } }
}

/// Why this one waits for a press.
struct PressWhy: View {
    let reason: SendByVoice.Reason

    var body: some View {
        HStack(alignment: .top, spacing: 8) {
            NIIcon("hand", size: 17).padding(.top, 1)
            Text(reason.why).ni(.small)
        }
        .foregroundStyle(NI.quiet)
        .padding(.top, 12)
        .accessibilityElement(children: .combine)
    }
}

/// The start of the email a reply answers. A press opens it.
private struct AnsweredBox: View {
    let answered: DraftFacts.Answered
    let thread: String
    @Environment(\.dynamicTypeSize) private var size

    var body: some View {
        Button { AppRouter.shared.open(.mail(.thread(id: thread, account: answered.account))) } label: {
            VStack(alignment: .leading, spacing: 1) {
                let top = size.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 1)) : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: 10))
                top {
                    Text(answered.name).font(.ni(14, .semibold)).frame(maxWidth: .infinity, alignment: .leading)
                    if let at = answered.at { Text(TodoRules.past(at)).ni(.caption).foregroundStyle(NI.quiet) }
                }
                Text(answered.words).ni(.small).foregroundStyle(NI.quiet).lineLimit(3)
            }
            .multilineTextAlignment(.leading)
            .foregroundStyle(NI.foreground)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.vertical, 10)
            .padding(.horizontal, 14)
            .background(NI.muted, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        }
        .buttonStyle(.niPress)
        .padding(.top, 10)
        .accessibilityElement(children: .combine)
        .accessibilityHint("Opens the email this answers")
        .accessibilityAddTraits(.isButton)
    }
}

/// Words the agent just put in.
private struct NewWords: TextAttribute {}

/// Puts a round tint behind them.
private struct NewWordsRenderer: TextRenderer {
    func draw(layout: Text.Layout, in context: inout GraphicsContext) {
        for line in layout {
            var mark: CGRect?
            for run in line where run[NewWords.self] != nil { mark = mark.map { $0.union(run.typographicBounds.rect) } ?? run.typographicBounds.rect }
            // Runs of one line that aren't next to each other each have their own.
            if line.filter({ $0[NewWords.self] == nil && $0.typographicBounds.rect.minX > (mark?.minX ?? 0) && $0.typographicBounds.rect.maxX < (mark?.maxX ?? 0) }).isEmpty {
                if let mark { fill(mark, in: &context) }
            } else {
                for run in line where run[NewWords.self] != nil { fill(run.typographicBounds.rect, in: &context) }
            }
        }
        for line in layout { context.draw(line) }
    }

    private func fill(_ rect: CGRect, in context: inout GraphicsContext) {
        context.fill(Path(roundedRect: rect.insetBy(dx: -3, dy: -1), cornerRadius: 5), with: .color(NI.ownWords))
    }
}

/// What a draft's card says beyond its words, read from the conversation the draft is in.
@MainActor
final class DraftFacts: ObservableObject {
    static let shared = DraftFacts()

    struct Answered: Equatable { let name: String; let at: Date?; let words: String; let account: String? }
    struct Facts: Equatable {
        var from: String?
        var answered: Answered?
        var bcc: [String] = []
        var files: [String] = []
        /// What people are called, by address.
        var names: [String: String] = [:]
        /// It isn't a draft any more: sent, or thrown away, somewhere else.
        var gone = false
    }

    @Published private var all: [String: Facts] = [:]
    private init() {}

    func of(_ draft: EmailDraftCard) -> Facts? { all[draft.draftID] }
    func forget() { all = [:] }

    func load(_ draft: EmailDraftCard) async {
        guard !draft.threadID.isEmpty else { return }
        guard var facts = await read(draft) else { return }
        // A draft made a moment ago may not be in its conversation yet: look again before calling it gone.
        if facts.gone {
            facts.gone = false
            all[draft.draftID] = facts
            try? await Task.sleep(for: .seconds(4))
            guard !Task.isCancelled, let again = await read(draft) else { return }
            facts = again
        }
        all[draft.draftID] = facts
    }

    private func read(_ draft: EmailDraftCard) async -> Facts? {
        guard let thread: MailThread = try? await AppAPI.call("GET", "/api/account/email/threads/\(AppAPI.segment(draft.threadID))") else { return nil }
        let drafts = (thread.messages ?? []).filter { $0.isDraft == true }
        let own = drafts.first { $0.id == draft.draftID } ?? (drafts.count == 1 ? drafts[0] : nil)
        var facts = Facts(from: thread.mailboxEmail, bcc: own?.bcc?.map(\.line) ?? [], files: own?.attachments?.compactMap(\.name) ?? [])
        for person in (thread.messages ?? []).flatMap({ [$0.from].compactMap { $0 } + ($0.to ?? []) + ($0.cc ?? []) }) {
            if let address = person.email?.lowercased(), let name = person.name, !name.isEmpty, name.lowercased() != address { facts.names[address] = name }
        }
        if draft.isReply, let letter = thread.letters.last(where: { $0.from?.email?.lowercased() != thread.mailboxEmail?.lowercased() }) ?? thread.letters.last {
            let text = letter.bodyText.flatMap { $0.isEmpty ? nil : $0 } ?? MailRules.plain(letter.bodyHtml ?? "")
            let words = MailRules.parted(text).words.split(whereSeparator: \.isWhitespace).joined(separator: " ")
            facts.answered = Answered(name: letter.from?.shown ?? "Unknown sender", at: AppAPI.date(letter.date), words: String(words.prefix(300)), account: thread.accountId)
        }
        // One only the website holds was never in the mailbox.
        facts.gone = drafts.isEmpty && !(thread.messages ?? []).isEmpty && draft.draftID != draft.rowID
        return facts
    }
}
