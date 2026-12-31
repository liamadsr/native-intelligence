import SwiftUI

/// Writing a new email: say who and what, and the agent writes it. It goes only on a press.
struct MailComposePage: View {
    let to: String?
    let name: String?
    @ObservedObject private var chat = ChatSessionStore.shared.general
    @ObservedObject private var actions = CardActions.shared
    @ObservedObject private var store = MailStore.shared
    /// The words asked for here. What the agent answered after them is this page's.
    @State private var asked: String?
    @State private var byHand = false

    private var person: String? { name.flatMap { $0.isEmpty ? nil : $0 } ?? to }

    var body: some View {
        NIPage("New email", ask: ask) {
            if let draft { MailDraftCard(original: draft, head: "Ready to send", addressed: true) { AppRouter.shared.back() } }
            else if asked != nil { answer }
            else { start }
        }
        .task {
            #if DEBUG
            if PreviewServer.value("-previewPage") == "PhComposed" { asked = PreviewServer.showWritten() }
            #endif
            if store.sorted == nil { await store.load() }
        }
        .sheet(isPresented: $byHand) { MailByHand(to: to) }
    }

    // MARK: - What the agent did with the words

    private var reply: [AgentMessage] {
        guard let asked, let mine = chat.messages.lastIndex(where: { $0.role == .user && $0.content == asked }) else { return [] }
        return chat.messages[(mine + 1)...].filter { $0.role == .assistant }
    }

    /// The draft this page asked for, and its later versions.
    private var draft: EmailDraftCard? {
        guard asked != nil else { return nil }
        let pieces = reply.flatMap { chat.pieces[$0.id] ?? [] } + chat.streamingPieces
        return pieces.compactMap { if case .card(.email(let draft)) = $0 { draft } else { nil } }.last ?? kept
    }

    /// While a change is being written, the draft stays up.
    @State private var kept: EmailDraftCard?

    private var ask: NIAsk {
        var about = "The person is on the page for writing a new email."
        if let to { about += " It is to \(name.map { "\($0) <\(to)>" } ?? to)." }
        if let draft { about += " The draft \(draft.draftID) in the thread \(draft.threadID) is on the screen; a change they ask for is to that draft." }
        else { about += " Write it as a draft. Don’t send it." }
        return NIAsk(placeholder: draft == nil ? "Say it or type it" : "What should change?", context: about) { words in
            guard Signal.shared.online else {
                Toasts.shared.show("No signal. Try again when you’re back.")
                return false
            }
            let before = draft
            do {
                try await chat.say(words, about: about)
                kept = before
                asked = words
                return true
            } catch {
                Toasts.shared.show(AppAPI.words(error))
                return false
            }
        }
    }

    @ViewBuilder private var answer: some View {
        let words = ChatReplyText.strippingComments(chat.streamingContent ?? reply.last?.content ?? "", streaming: chat.streamingContent != nil)
        HStack(alignment: .top, spacing: 12) {
            iOSAgentOrb(status: chat.isProcessing ? .working : .resting, size: 28).padding(.top, 2)
            Group {
                if !words.isEmpty { ReplyWords(text: words, lead: true) }
                else { Text(chat.lastError ?? (chat.isProcessing ? "Writing it" : "Nothing was written. Say it again.")).ni(.lead).foregroundStyle(NI.quiet) }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.top, 14)
        ForEach(chat.inputRequests) { AskedQuestion(request: $0).padding(.top, 14) }
    }

    // MARK: - Before anything is said

    private var start: some View {
        VStack(spacing: 0) {
            iOSAgentOrb(status: .listening, size: 96)
            Text(person.map { "What should it say to \($0)?" } ?? "Who’s it for, and what about?").ni(.title)
                .multilineTextAlignment(.center).accessibilityAddTraits(.isHeader)
                .padding(.top, 36).padding(.bottom, 34)
            ForEach(examples, id: \.self) { words in
                Button { AskDrafts.shared.offered = words + " " } label: { MailExample(words: words + "…") }.buttonStyle(.niPress).padding(.top, 14)
            }
            Button("Write it yourself") { byHand = true }.buttonStyle(.niPlain).padding(.top, 14)
        }
        .foregroundStyle(NI.foreground)
        .frame(maxWidth: .infinity)
        .padding(.top, 44)
    }

    /// The start of a sentence about people who wrote lately, for the person to finish.
    private var examples: [String] {
        guard person == nil else { return [] }
        var names: [String] = []
        for item in store.shown(in: .customers) + store.shown(in: .team) where !item.from.contains("@") && !item.from.hasPrefix("To ") && !names.contains(item.from) { names.append(item.from) }
        return zip(names.prefix(2), ["Write to %@ about", "Tell %@ that"]).map { String(format: $1, $0) }
    }
}

/// Something to say, as a raised pill.
struct MailExample: View {
    let words: String

    var body: some View {
        Text("“\(words)”").font(.ni(16, .semibold)).multilineTextAlignment(.leading)
            .foregroundStyle(NI.foreground)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.vertical, 12).padding(.leading, 14).padding(.trailing, 16)
            .niRaised(RoundedRectangle(cornerRadius: 24, style: .continuous))
    }
}

/// A new email in the person's own words, from first to last.
struct MailByHand: View {
    @State private var to: String
    @State private var subject = ""
    @State private var words = ""
    @State private var mailboxes: [Mailbox] = []
    @State private var from: String?
    @State private var problem: String?
    @State private var sending = false
    @Environment(\.dismiss) private var dismiss

    init(to: String?) { _to = State(initialValue: to ?? "") }

    struct Mailbox: Decodable, Identifiable {
        let id: String
        let capability: String?
        let accountEmail: String?
        let isEnabled: Bool?
        let isPrimary: Bool?
        let workspaceIds: [String]?
    }
    private struct Status: Decodable { let accounts: [Mailbox]? }

    private var title: String { subject.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var ready: Bool { from != nil && MailRules.addresses(to) != nil && !title.isEmpty && !words.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && !sending }

    var body: some View {
        VStack(spacing: 0) {
            NITopBar(leading: .close) { NIBarTitle("New email") } trailing: {
                NIRoundButton(icon: "arrow-up", label: "Send", fill: NI.primary, ink: NI.onPrimary) { Task { await send() } }
                    .disabled(!ready).opacity(ready ? 1 : 0.4)
            }
            .padding(.top, 12)
            VStack(alignment: .leading, spacing: 0) {
                if mailboxes.count > 1 {
                    field("From") {
                        Menu {
                            ForEach(mailboxes) { box in Button(box.accountEmail ?? "Mailbox") { from = box.id } }
                        } label: {
                            HStack { Text(mailboxes.first { $0.id == from }?.accountEmail ?? "").lineLimit(1); NIIcon("chevron-down", size: 16) }.foregroundStyle(NI.foreground)
                        }
                    }
                }
                field("To") {
                    TextField("", text: $to).keyboardType(.emailAddress).textContentType(.emailAddress).textInputAutocapitalization(.never).autocorrectionDisabled().accessibilityLabel("To")
                }
                field("Subject") { TextField("", text: $subject).accessibilityLabel("Subject") }
                TextEditor(text: $words).font(.ni(16)).scrollContentBackground(.hidden).padding(.horizontal, -5).padding(.top, 6).accessibilityLabel("Message")
                if let problem { Text(problem).ni(.small).foregroundStyle(NI.Ink.red).padding(.vertical, 10) }
            }
            .padding(.horizontal, 20)
        }
        .foregroundStyle(NI.foreground)
        .presentationBackground(NI.background)
        .presentationCornerRadius(32)
        .interactiveDismissDisabled(!words.isEmpty)
        .task { await load() }
    }

    private func field(_ name: String, @ViewBuilder _ content: () -> some View) -> some View {
        VStack(spacing: 0) {
            HStack(spacing: 10) {
                Text(name).foregroundStyle(NI.quiet).accessibilityHidden(true)
                content().frame(maxWidth: .infinity, alignment: .leading)
            }
            .font(.ni(16)).frame(minHeight: 48)
            NI.line.frame(height: 1)
        }
    }

    /// When a send was tried whose answer never came.
    @State private var unsure: Date?

    private func load() async {
        do {
            let status: Status = try await AppAPI.call("GET", "/api/oauth/status")
            let space = AppAPI.workspace?.uuidString.lowercased() ?? ""
            mailboxes = (status.accounts ?? []).filter { $0.capability == "email" && $0.isEnabled != false && ($0.workspaceIds?.contains(space) ?? false) }
            from = (mailboxes.first { $0.isPrimary == true } ?? mailboxes.first)?.id
            problem = from == nil ? "No mailbox is connected to this space, so nothing can be sent from here." : nil
        } catch { problem = AppAPI.words(error) }
    }

    private func send() async {
        guard ready, let from, let people = MailRules.addresses(to) else { return }
        sending = true
        defer { sending = false }
        struct Answer: Decodable {
            struct Row: Decodable { let id: String }
            let scheduled: Row
        }
        let here = AppRouter.shared.path
        do {
            let id: String
            // The last try may have been taken although its answer was lost: look before it goes twice.
            if let unsure, let held = try await CardActions.scheduled().first(where: { row in
                row.subject == title && row.status != "failed" && Set((row.toEmails ?? []).map { $0.lowercased() }) == Set(people.map { $0.lowercased() })
                    && (AppAPI.date(row.createdAt) ?? .distantPast) > unsure.addingTimeInterval(-90)
            }) { id = held.id }
            else if let unsure, Date().timeIntervalSince(unsure) > SendByVoice.undoSeconds - 5 {
                self.unsure = nil
                problem = "I can’t tell whether it went. Look in your sent mail before you send it again."
                return
            } else {
                let began = Date()
                do {
                    let answer: Answer = try await AppAPI.call("POST", "/api/account/email/scheduled", body: [
                        "account_id": from, "to": people, "subject": title, "body_html": MailRules.html(words),
                        "send_at": began.addingTimeInterval(SendByVoice.undoSeconds).formatted(.iso8601),
                    ])
                    id = answer.scheduled.id
                } catch {
                    if !(error is EveHTTPError) { unsure = began }
                    throw error
                }
            }
            unsure = nil
            dismiss()
            AppRouter.shared.back(from: here)
            let who = people.count > 1 ? "\(people[0]) and \(people.count - 1) more" : people[0]
            Toasts.shared.show("Going to \(who) in a minute", seconds: 10) {
                do {
                    let _: AppAPI.Done = try await AppAPI.call("POST", "/api/account/email/scheduled/\(AppAPI.segment(id))/cancel")
                    Toasts.shared.show("Taken back. It’s in your drafts.")
                } catch let error as EveHTTPError where error.status == 409 { Toasts.shared.show("It has already gone.") }
                catch { Toasts.shared.show(AppAPI.words(error)) }
            }
        } catch { problem = AppAPI.words(error) }
    }
}
