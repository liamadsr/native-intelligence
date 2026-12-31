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

    /// A part's name, close to the words under it. On a page of its own it is a little bigger.
    private func heading(_ part: BlockConfiguration) -> some View {
        part.label
            .markdownTextStyle { FontFamily(.custom("NIInter-SemiBold")); FontSize(lead ? 18 : 16) }
            .markdownMargin(top: lead ? 20 : 12, bottom: 3)
    }

    var body: some View {
        Markdown(text)
            .markdownTextStyle {
                FontFamily(.custom("NIInter-Regular"))
                FontSize(lead ? 17 : 16)
                ForegroundColor(NI.foreground)
            }
            .markdownTextStyle(\.link) { ForegroundColor(NI.selectedInk) }
            .markdownTextStyle(\.strong) { FontFamily(.custom("NIInter-SemiBold")) }
            .markdownBlockStyle(\.paragraph) { $0.label.relativeLineSpacing(.em(lead ? 0.28 : 0.2)).markdownMargin(top: 0, bottom: lead ? 12 : 10) }
            .markdownBlockStyle(\.heading1) { heading($0) }
            .markdownBlockStyle(\.heading2) { heading($0) }
            .markdownBlockStyle(\.heading3) { heading($0) }
            .todoMarks()
            .textSelection(.enabled)
    }
}

struct MessageView: View {
    let message: AgentMessage
    let pieces: [ChatPiece]
    var photos: [URL] = []
    var asked: String?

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
            PiecesView(pieces: pieces.isEmpty ? [.text(message.content)] : pieces, asked: asked, at: message.timestamp)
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
    var asked: String?
    var at = Date()

    var body: some View {
        ForEach(Array(pieces.enumerated()), id: \.offset) { index, piece in
            switch piece {
            case .text(let text):
                let shown = ChatReplyText.strippingComments(text, streaming: streaming && index == pieces.count - 1).trimmingCharacters(in: .whitespacesAndNewlines)
                if !streaming, let long = LongAnswer(shown, asked: asked) {
                    if let opening = long.opening { AgentWords { ReplyWords(text: opening) } }
                    LongAnswerCard(answer: long, at: at)
                } else if !shown.isEmpty { AgentWords { ReplyWords(text: shown) } }
            case .card(let card):
                ChatCardView(card: card).padding(.vertical, 4)
            }
        }
    }
}

/// The start of a long answer. A press opens all of it.
private struct LongAnswerCard: View {
    let answer: LongAnswer
    let at: Date

    var body: some View {
        Button { AppRouter.shared.open(.answer(answer, at: at)) } label: {
            ReplyWords(text: answer.rest)
                .allowsHitTesting(false)
                .padding(16)
                .frame(maxWidth: .infinity, alignment: .topLeading)
                .fixedSize(horizontal: false, vertical: true)
                .frame(height: 236, alignment: .top)
                .overlay(alignment: .bottom) {
                    HStack(spacing: 8) { NIIcon("maximize-2", size: 17); Text("Read all of it").ni(.head) }
                        .foregroundStyle(NI.foreground)
                        .frame(maxWidth: .infinity, minHeight: 80, alignment: .bottom)
                        .padding(.bottom, 16)
                        .background(LinearGradient(stops: [.init(color: NI.raise.opacity(0), location: 0), .init(color: NI.raise, location: 0.6)], startPoint: .top, endPoint: .bottom))
                }
                .clipShape(RoundedRectangle(cornerRadius: 26, style: .continuous))
                .niRaised(RoundedRectangle(cornerRadius: 26, style: .continuous))
        }
        .buttonStyle(.niPress)
        .padding(.vertical, 4)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(answer.title). A long answer.")
        .accessibilityHint("Opens all of it")
        .accessibilityAddTraits(.isButton)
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
                    NIFold(icon: "check", title: "Going to \(draft.toName)",
                           detail: time.date < at ? "Undo until \(at.formatted(date: .omitted, time: .shortened))" : draft.subject)
                        .overlay(alignment: .trailing) {
                            if time.date < at {
                                Button("Undo") { Task { await actions.undo(original) } }
                                    .font(.ni(15, .semibold)).foregroundStyle(NI.foreground).frame(minHeight: 44).padding(.trailing, 16)
                            }
                        }
                }
            }
            .task { await actions.settle(original) }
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
            ForEach([("Cc", draft.cc), ("Bcc", draft.bcc)].filter { !$0.1.isEmpty }, id: \.0) { word, people in
                (Text(word + "  ").foregroundStyle(NI.quiet) + Text(people.map { let who = EmailDraftCard.split($0); return who.name.map { "\($0), \(who.address)" } ?? who.address }.joined(separator: "; ")))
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

    /// Asked for since this came up, so "settled" is the server's word and not an old list's.
    @State private var checked = false

    var body: some View {
        Group { card }.task {
            if item == nil { await needs.refresh() }
            checked = true
        }
    }

    @State private var undone: String?

    @ViewBuilder private var card: some View {
        if let undone {
            NIFold(icon: "triangle-alert", title: "It didn’t go through", detail: undone)
        } else if let answered {
            NIFold(icon: answered == .dismiss ? "x" : "check", title: answered == .dismiss ? "You said no" : "You said yes", detail: item?.title)
        } else if item == nil, needs.loaded, checked {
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
            } catch let error as EveHTTPError where error.code == "NOT_DONE" { undone = error.message }
            catch { Toasts.shared.show(AppAPI.words(error)) }
            busy = false
        }
    }
}

/// A question the agent asked in the middle of its work. A press answers it, and so do words in the
/// message box; there is nothing to submit. Something that needs a yes keeps its two buttons.
struct AskedQuestion: View {
    let request: EveInputRequest
    @ObservedObject var chat: iOSEveChatViewModel
    @State private var picked: [String] = []

    init(request: EveInputRequest, chat: iOSEveChatViewModel? = nil) {
        self.request = request
        self.chat = chat ?? ChatSessionStore.shared.general
    }

    private struct Choice: Identifiable {
        let id: String
        let label: String
        var detail: String?
    }

    private var questions: [(ask: String, choices: [Choice])] {
        request.questions.map { question in
            (question["question"] as? String ?? "", (question["options"] as? [[String: Any]] ?? []).compactMap { option in
                (option["label"] as? String).map { Choice(id: $0, label: $0, detail: option["description"] as? String) }
            })
        }
    }

    /// A yes or no before something is done, rather than a question.
    private var isYesOrNo: Bool { request.questions.isEmpty && request.options.count == 2 && request.options.allSatisfy { $0.label.count <= 14 } }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if isYesOrNo {
                NICardFrame {
                    Text(request.prompt).ni(.bodyMedium)
                    let no = request.options.first { $0.isDestructive || ["cancel", "deny"].contains($0.id) } ?? request.options[1]
                    let yes = request.options.first { $0.id != no.id } ?? request.options[0]
                    HStack(spacing: 8) {
                        Button(no.label) { answer(no.id, nil) }.buttonStyle(.niCard(.second))
                        Button(yes.label) { answer(yes.id, nil) }.buttonStyle(.niCard(.primary))
                    }
                    .padding(.top, 14)
                }
                .padding(.vertical, 4)
            } else if questions.isEmpty {
                AgentWords { ReplyWords(text: request.prompt) }
                ForEach(request.options) { option in choice(Choice(id: option.id, label: option.label)) { answer(option.id, nil) } }
            } else {
                // One question at a time, with what was picked for the ones before.
                ForEach(Array(questions.prefix(picked.count + 1).enumerated()), id: \.offset) { index, question in
                    AgentWords { Text(question.ask).ni(.body) }
                    if index < picked.count {
                        HStack { Spacer(minLength: 40); MyWords(text: picked[index]) }
                    } else {
                        ForEach(question.choices) { option in
                            // "You pick", after choices that say more.
                            if option.id == question.choices.last?.id, option.detail == nil, question.choices.contains(where: { $0.detail != nil }) {
                                Button { pick(option.label) } label: { Text(option.label).ni(.sub).foregroundStyle(NI.quiet).frame(maxWidth: .infinity, minHeight: 48, alignment: .leading) }
                                    .buttonStyle(.niPress).padding(.top, 6)
                            } else { choice(option) { pick(option.label) } }
                        }
                    }
                }
            }
        }
        .disabled(chat.isProcessing)
    }

    private func choice(_ choice: Choice, _ press: @escaping () -> Void) -> some View {
        Button(action: press) {
            VStack(alignment: .leading, spacing: 0) {
                Text(choice.label).ni(.bodyStrong)
                if let detail = choice.detail, !detail.isEmpty { Text(detail).ni(.small).foregroundStyle(NI.quiet) }
            }
            .multilineTextAlignment(.leading)
            .foregroundStyle(NI.foreground)
            .frame(maxWidth: .infinity, minHeight: 24, alignment: .leading)
            .padding(.vertical, 12)
            .padding(.leading, 14)
            .padding(.trailing, 16)
            .niRaised(RoundedRectangle(cornerRadius: 24, style: .continuous))
        }
        .buttonStyle(.niPress)
        .padding(.top, 6)
    }

    private func pick(_ label: String) {
        picked.append(label)
        guard picked.count == questions.count else { return }
        let words = zip(questions, picked).map { "\($0.ask): \($1)" }.joined(separator: "\n")
        // The way on is the option that isn't a no.
        answer(request.goOn, words)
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
