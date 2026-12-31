import MarkdownUI
import SwiftUI

/// The raised card of the design, 16 points inside.
struct NICardFrame<Content: View>: View {
    var vertical: CGFloat = 16
    @ViewBuilder var content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: 0) { content }
            .foregroundStyle(NI.foreground)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 16)
            .padding(.vertical, vertical)
            .niRaised(RoundedRectangle(cornerRadius: 26, style: .continuous))
    }
}

/// The person's words.
struct MyWords: View {
    let text: String

    var body: some View {
        Text(text).ni(.body)
            .foregroundStyle(NI.foreground)
            .textSelection(.enabled)
            .padding(.horizontal, 16)
            .padding(.vertical, 11)
            .background(NI.ownWords, in: NIBubbleShape(mine: true))
            .accessibilityLabel("You: \(text)")
    }
}

/// The agent's words, in their grey bubble.
struct AgentWords<Content: View>: View {
    @ViewBuilder var content: Content

    var body: some View {
        content
            .foregroundStyle(NI.foreground)
            .padding(.horizontal, 16)
            .padding(.vertical, 11)
            .background(NI.muted, in: NIBubbleShape(mine: false))
            .padding(.trailing, 36)
    }
}

/// A reply's markdown, in the app's type. Links to the website's own pages open in the browser.
struct ReplyWords: View {
    let text: String
    var lead = false

    var body: some View {
        Markdown(text)
            .markdownTextStyle {
                FontFamily(.custom("NIInter-Regular"))
                FontSize(lead ? 17 : 16)
                ForegroundColor(NI.foreground)
            }
            .markdownTextStyle(\.link) { ForegroundColor(NI.selectedInk) }
            .markdownTextStyle(\.strong) { FontFamily(.custom("NIInter-SemiBold")) }
            .markdownBlockStyle(\.paragraph) { $0.label.relativeLineSpacing(.em(0.2)).markdownMargin(top: 0, bottom: 10) }
            .todoMarks()
            .textSelection(.enabled)
    }
}

struct MessageView: View {
    let message: AgentMessage
    let pieces: [ChatPiece]
    var photos: [URL] = []

    var body: some View {
        if message.role == .user {
            VStack(alignment: .trailing, spacing: 8) {
                ForEach(photos, id: \.self) { url in
                    AsyncImage(url: url) { $0.resizable().scaledToFit() } placeholder: { NI.muted.frame(width: 226, height: 150) }
                        .frame(maxWidth: 226, maxHeight: 300)
                        .clipShape(RoundedRectangle(cornerRadius: 19, style: .continuous))
                        .padding(5)
                        .background(NI.ownWords, in: RoundedRectangle(cornerRadius: 24, style: .continuous))
                        .accessibilityLabel("Your photo")
                }
                if photos.isEmpty || message.content != ChatFile.wordless(photos.count) { HStack { Spacer(minLength: 40); MyWords(text: message.content) } }
            }
            .frame(maxWidth: .infinity, alignment: .trailing)
        } else {
            PiecesView(pieces: pieces.isEmpty ? [.text(message.content)] : pieces)
                .contextMenu {
                    if !message.content.isEmpty {
                        Button("Copy", systemImage: "doc.on.doc") { UIPasteboard.general.string = ChatReplyText.strippingComments(message.content) }
                    }
                }
        }
    }
}

/// A reply, in the order it came: words, then a card, then more words.
struct PiecesView: View {
    let pieces: [ChatPiece]
    var streaming = false

    var body: some View {
        ForEach(Array(pieces.enumerated()), id: \.offset) { index, piece in
            switch piece {
            case .text(let text):
                let shown = ChatReplyText.strippingComments(text, streaming: streaming && index == pieces.count - 1).trimmingCharacters(in: .whitespacesAndNewlines)
                if !shown.isEmpty { AgentWords { ReplyWords(text: shown) } }
            case .card(let card):
                ChatCardView(card: card).padding(.vertical, 4)
            }
        }
    }
}

struct ChatCardView: View {
    let card: ChatCard

    var body: some View {
        switch card {
        case .email(let draft): EmailCardView(original: draft)
        case .list(let list): ListCardView(list: list)
        case .approval(let id, let message): ApprovalCardView(id: id, message: message)
        }
    }
}

/// A message the agent wrote. Send holds it a minute, so it can be taken back.
struct EmailCardView: View {
    let original: EmailDraftCard
    @ObservedObject private var actions = CardActions.shared
    @State private var why: SendByVoice.Reason?
    @State private var editing = false

    private var draft: EmailDraftCard { actions.shown(original) }

    var body: some View {
        switch actions.state(of: original) {
        case .waiting: open
        case .going(_, let at):
            TimelineView(.periodic(from: .now, by: 1)) { time in
                HStack(spacing: 12) {
                    NIFold(icon: "check", title: time.date < at ? "Going to \(draft.toName)" : "Sent to \(draft.toName)",
                           detail: time.date < at ? "Undo until \(at.formatted(date: .omitted, time: .shortened))" : draft.subject)
                        .overlay(alignment: .trailing) {
                            if time.date < at {
                                Button("Undo") { Task { await actions.undo(original) } }
                                    .font(.ni(15, .semibold)).foregroundStyle(NI.foreground).frame(minHeight: 44).padding(.trailing, 16)
                            }
                        }
                }
            }
        case .sent(let at): NIFold(icon: "check", title: "Sent to \(draft.toName)", detail: at.formatted(date: .omitted, time: .shortened))
        case .discarded: NIFold(icon: "trash-2", title: "Put away", detail: draft.subject)
        }
    }

    private var open: some View {
        NICardFrame {
            NICardHead(section: .mail, text: draft.isReply ? "Reply" : "Email")
            if !draft.subject.isEmpty { Text(draft.subject).ni(.card).padding(.top, 2) }
            Rectangle().fill(NI.line).frame(height: 1).padding(.top, 10)
            if !draft.to.isEmpty {
                (Text("To  ").foregroundStyle(NI.quiet) + Text(draft.to.map { let who = EmailDraftCard.split($0); return who.name.map { "\($0), \(who.address)" } ?? who.address }.joined(separator: "; ")))
                    .ni(.small).padding(.vertical, 9)
                Rectangle().fill(NI.line).frame(height: 1)
            }
            Text(draft.body).ni(.body).textSelection(.enabled).padding(.top, 12)
            HStack(spacing: 8) {
                Button("Edit") { editing = true }.buttonStyle(.niCard(.second))
                Button("Send") {
                    Task { if let problem = await actions.send(original) { Toasts.shared.show(problem) } }
                }
                .buttonStyle(.niCard(.primary))
                .disabled(actions.busy.contains(original.draftID))
            }
            .padding(.top, 14)
            if let why {
                HStack(spacing: 8) {
                    NIIcon("hand", size: 17)
                    Text(why.why).ni(.small)
                }
                .foregroundStyle(NI.quiet)
                .padding(.top, 12)
            }
        }
        .task(id: draft) { why = await actions.needsPress(original) }
        .sheet(isPresented: $editing) { DraftEditor(draft: draft) }
    }
}

/// The person's own changes to a draft. They go with it when it is sent.
struct DraftEditor: View {
    let draft: EmailDraftCard
    @State private var subject: String
    @State private var words: String
    @Environment(\.dismiss) private var dismiss

    init(draft: EmailDraftCard) {
        self.draft = draft
        _subject = State(initialValue: draft.subject)
        _words = State(initialValue: draft.body)
    }

    var body: some View {
        VStack(spacing: 0) {
            NITopBar(leading: .close) { NIBarTitle("Edit") } trailing: {
                NIRoundButton(icon: "check", label: "Keep the changes", fill: NI.primary, ink: NI.onPrimary) {
                    CardActions.shared.edit(EmailDraftCard(draftID: draft.draftID, threadID: draft.threadID, subject: subject, to: draft.to, cc: draft.cc, bcc: draft.bcc, body: words, isReply: draft.isReply))
                    dismiss()
                }
            }
            .padding(.top, 12)
            TextField("Subject", text: $subject).font(.ni(18, .semibold)).padding(.horizontal, 20).padding(.vertical, 10)
            Rectangle().fill(NI.line).frame(height: 1).padding(.horizontal, 20)
            TextEditor(text: $words).font(.ni(16)).scrollContentBackground(.hidden).padding(.horizontal, 15).padding(.top, 6)
        }
        .foregroundStyle(NI.foreground)
        .presentationBackground(NI.background)
        .presentationCornerRadius(32)
    }
}

/// A list the agent put up: its first rows, each to its own page where the phone has one.
struct ListCardView: View {
    let list: ListCard

    var body: some View {
        NICardFrame {
            NICardHead(section: section, text: list.count > list.rows.count ? "\(list.title) · \(list.count)" : list.title)
            if list.rows.isEmpty { Text("Nothing here.").ni(.sub).foregroundStyle(NI.quiet) }
            ForEach(Array(list.rows.prefix(6).enumerated()), id: \.element.id) { index, row in
                let last = index == min(list.rows.count, 6) - 1
                if let route = route(row) {
                    Button { AppRouter.shared.open(route) } label: {
                        NIRow(title: row.title, detail: row.detail.map(Text.init), minHeight: 56, line: !last, trail: { NIChevron() })
                    }
                    .buttonStyle(.niPress)
                } else {
                    NIRow(title: row.title, detail: row.detail.map(Text.init), minHeight: 56, line: !last)
                }
            }
            if list.count > 6 { Text("And \(list.count - 6) more.").ni(.small).foregroundStyle(NI.quiet).padding(.top, 8) }
        }
    }

    private var section: NISection {
        switch (list.kind, list.entity) {
        case ("calendar", _): .calendar
        case ("mail", _): .mail
        case (_, "contact"), (_, "company"), (_, "deal"): .contacts
        case (_, "document"): .drive
        default: .tasks
        }
    }

    private func route(_ row: ListCard.Row) -> AppRoute? {
        if list.kind == "mail" { return .mail(.thread(id: row.id, account: nil)) }
        switch list.entity {
        case "action": return UUID(uuidString: row.id).map { .todo(.action(id: $0)) }
        case "capture": return UUID(uuidString: row.id).map { .captures(.capture(id: $0)) }
        case "contact": return .people(.person(id: row.id))
        case "company": return .people(.company(id: row.id))
        case "deal": return .deals(.deal(id: row.id))
        case "document": return .drive(.document(id: row.id))
        default: return nil
        }
    }
}

/// Something the agent may only do with a yes. The yes is a press, never a word.
struct ApprovalCardView: View {
    let id: String
    let message: String
    @ObservedObject private var needs = NeedsYou.shared
    @State private var answered: NeedsYou.Answer?
    @State private var busy = false

    private var item: NeedItem? { needs.items.first { $0.id == id } }

    var body: some View {
        if let answered {
            NIFold(icon: answered == .dismiss ? "x" : "check", title: answered == .dismiss ? "You said no" : "You said yes", detail: item?.title)
        } else if item == nil, needs.loaded {
            NIFold(icon: "check", title: "This one is settled")
        } else {
            NICardFrame {
                NICardHead(section: .tasks, text: "Needs your yes")
                Text(item?.title ?? message).ni(.card)
                if let detail = item?.detail { Text(detail).ni(.sub).foregroundStyle(NI.quiet).padding(.top, 4) }
                HStack(spacing: 8) {
                    Button("No") { say(.dismiss) }.buttonStyle(.niCard(.second))
                    Button("Yes") { say(.accept) }.buttonStyle(.niCard(.primary))
                }
                .disabled(busy)
                .padding(.top, 14)
            }
            .task { if item == nil { await needs.refresh() } }
        }
    }

    private func say(_ answer: NeedsYou.Answer) {
        busy = true
        let title = item?.title ?? message
        Task {
            do {
                try await needs.answer(id, answer)
                answered = answer
                AgentCall.shared.note(answer == .accept ? "Yes to: \(title)" : "No to: \(title)")
            } catch { Toasts.shared.show(AppAPI.words(error)) }
            busy = false
        }
    }
}

/// A question the agent asked in the middle of its work, with what can be picked. Words in the message box answer it too.
struct AskedQuestion: View {
    let request: EveInputRequest
    @ObservedObject var chat: iOSEveChatViewModel
    @State private var picked: [Int: String] = [:]

    init(request: EveInputRequest, chat: iOSEveChatViewModel? = nil) {
        self.request = request
        self.chat = chat ?? ChatSessionStore.shared.general
    }

    var body: some View {
        NICardFrame {
            if request.questions.isEmpty {
                Text(request.prompt).ni(.bodyMedium)
                choices(request.options.map { ($0.label, $0.id) }) { _, id in answer(id, nil) }
            } else {
                ForEach(Array(request.questions.enumerated()), id: \.offset) { index, question in
                    Text(question["question"] as? String ?? "").ni(.bodyMedium).padding(.top, index == 0 ? 0 : 16)
                    let labels = (question["options"] as? [[String: Any]] ?? []).compactMap { $0["label"] as? String }
                    choices(labels.map { ($0, $0) }, picked: picked[index]) { label, _ in
                        picked[index] = label
                        if request.questions.count == 1 { finish() }
                    }
                }
                if request.questions.count > 1 {
                    Button("Send answers") { finish() }.buttonStyle(.niCard(.primary)).disabled(picked.count < request.questions.count).padding(.top, 14)
                }
            }
        }
        .disabled(chat.isProcessing)
        .padding(.vertical, 4)
    }

    @ViewBuilder
    private func choices(_ options: [(String, String)], picked: String? = nil, _ pick: @escaping (String, String) -> Void) -> some View {
        if options.count == 2, options.allSatisfy({ $0.0.count <= 14 }), picked == nil {
            HStack(spacing: 8) {
                Button(options[1].0) { pick(options[1].0, options[1].1) }.buttonStyle(.niCard(.second))
                Button(options[0].0) { pick(options[0].0, options[0].1) }.buttonStyle(.niCard(.primary))
            }
            .padding(.top, 14)
        } else if !options.isEmpty {
            VStack(spacing: 0) {
                ForEach(Array(options.enumerated()), id: \.offset) { index, option in
                    Button { pick(option.0, option.1) } label: {
                        NIRow(title: option.0, minHeight: 52, line: index < options.count - 1, trail: {
                            if picked == option.0 { NIIcon("check", size: 20).foregroundStyle(NI.foreground) } else { NIChevron() }
                        })
                    }
                    .buttonStyle(.niPress)
                }
            }
            .padding(.top, 6)
        }
    }

    private func finish() {
        let words = request.questions.enumerated().compactMap { index, question in picked[index].map { "\(question["question"] as? String ?? "Question"): \($0)" } }.joined(separator: "\n")
        // The way on is the option that isn't a no.
        answer(request.options.first { !$0.isDestructive && !["cancel", "deny"].contains($0.id) }?.id, words)
    }

    private func answer(_ option: String?, _ text: String?) { Task { await chat.respond(to: request, optionID: option, text: text) } }
}

/// What a tool does, while it is doing it.
enum ToolWords {
    static func doing(_ tool: String) -> String {
        let name = tool.lowercased()
        if name.contains("email") || name.contains("mail") { return name.contains("create") || name.contains("draft") ? "Writing" : "Looking at your mail" }
        if name.contains("calendar") || name.contains("event") { return "Looking at your calendar" }
        if name.contains("capture") || name.contains("transcript") { return "Looking at your captures" }
        if name.contains("contact") || name.contains("compan") || name.contains("deal") { return "Looking at your customers" }
        if name.contains("action") || name.contains("task") { return "Looking at your to-dos" }
        if name.contains("search") || name.contains("find") { return "Looking it up" }
        return "On it"
    }
}
