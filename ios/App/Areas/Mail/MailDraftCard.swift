import SwiftUI

/// A draft that waits for the person, on its own page: the words, Edit, and Send. Send holds it a minute, so it can be taken back.
struct MailDraftCard: View {
    let original: EmailDraftCard
    let head: String
    /// Whether it says what it is about and who it is to. A reply stands under what it answers.
    var addressed = false
    /// After Send was pressed and the server took it.
    var sent: () -> Void = {}
    @ObservedObject private var actions = CardActions.shared
    @State private var why: SendByVoice.Reason?
    @State private var editing = false

    private var draft: EmailDraftCard { actions.shown(original) }

    var body: some View {
        if case .waiting = actions.state(of: original) { open } else { EmailCardView(original: original) }
    }

    private var open: some View {
        NICardFrame {
            NICardHead(section: .mail, text: head)
            if addressed {
                if !draft.subject.isEmpty { Text(draft.subject).ni(.card) }
                NI.line.frame(height: 1).padding(.top, 10)
                people("To", draft.to)
                people("Cc", draft.cc)
                people("Bcc", draft.bcc)
            }
            Text(draft.body).ni(.body).textSelection(.enabled).padding(.top, addressed ? 12 : 0)
            HStack(spacing: 8) {
                Button("Edit") { editing = true }.buttonStyle(.niCard(.second))
                Button("Send") {
                    Task {
                        if let problem = await actions.send(original) { Toasts.shared.show(problem) }
                        else if actions.state(of: original) != .waiting { sent() }
                    }
                }
                .buttonStyle(.niCard(.primary))
                .disabled(actions.busy.contains(original.draftID) || draft.to.isEmpty)
            }
            .padding(.top, 14)
            if let why {
                HStack(alignment: .top, spacing: 8) {
                    NIIcon("hand", size: 16).padding(.top, 1)
                    Text(why.why).ni(.small)
                }
                .foregroundStyle(NI.quiet)
                .padding(.top, 12)
            }
        }
        .task(id: draft) { why = await actions.needsPress(original) }
        .sheet(isPresented: $editing) { DraftEditor(draft: draft) }
    }

    @ViewBuilder
    private func people(_ word: String, _ list: [String]) -> some View {
        if !list.isEmpty {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text(word).foregroundStyle(NI.quiet)
                Text(list.map { let who = EmailDraftCard.split($0); return who.name.map { "\($0), \(who.address)" } ?? who.address }.joined(separator: "; "))
            }
            .ni(.small)
            .padding(.vertical, 9)
            .accessibilityElement(children: .combine)
            NI.line.frame(height: 1)
        }
    }
}
