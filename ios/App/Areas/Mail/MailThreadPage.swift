import QuickLook
import SwiftUI

/// An email: what they wrote, and the reply that is ready.
struct MailThreadPage: View {
    let id: String
    let account: String?
    @StateObject private var model = MailThreadModel()
    @ObservedObject private var store = MailStore.shared
    @ObservedObject private var asked = AskAnywhere.shared
    @ObservedObject private var actions = CardActions.shared
    @State private var laterOpen = false
    @State private var opened: Set<String> = []
    @State private var file: URL?

    var body: some View {
        NIPage(ask: ask, refresh: { await model.load(id, account: account) }) {
            EmptyView()
        } trailing: {
            if let thread = model.thread {
                NIRoundButton(icon: "archive", label: "Done") { leave { await store.archive(thread.threadId) } }
                // Putting off is part of the new Mail.
                if store.sorted == true { NIRoundButton(icon: "clock", label: "Later") { laterOpen = true } }
            }
        } content: {
            if let thread = model.thread { page(thread) }
            else if let problem = model.problem { NILoadFailed(message: problem) { Task { await model.load(id, account: account) } } }
            else { ProgressView().frame(maxWidth: .infinity).padding(.top, 60) }
        }
        .task {
            // Whether it can be put off depends on the sorted mail, which this page doesn't wait for.
            if store.sorted == nil { Task { await store.load() } }
            await model.load(id, account: account)
            #if DEBUG
            if PreviewServer.value("-previewPage") == "PhLater" { laterOpen = true }
            #endif
        }
        // The agent's answer went away: what it wrote may be a new draft here.
        .onChange(of: asked.answer) { _, answer in if answer == nil { Task { await model.load(id, account: account) } } }
        .sheet(isPresented: $laterOpen) {
            MailLaterSheet { choice in
                guard let thread = model.thread else { return }
                leave { await store.later(thread.threadId, account: thread.accountId ?? account, choice) }
            }
        }
        .quickLookPreview($file)
    }

    private var ask: NIAsk {
        guard let thread = model.thread else { return NIAsk(placeholder: "Say what to answer") }
        let from = thread.latest?.from?.shown ?? "someone"
        var context = "The person is on the email thread \(thread.threadId) “\(thread.subject ?? "")” from \(from)."
        if let draft = model.draft { context += " The reply waiting on it is the draft \(draft.draftID); a change they ask for is to that draft." }
        return NIAsk(placeholder: model.draft == nil ? "Say what to answer" : "Say what to change", context: context)
    }

    /// Back to the list when it worked. It stays open when it didn't, with why.
    private func leave(_ act: @escaping () async -> Bool) {
        Task { if await act() { AppRouter.shared.back() } }
    }

    @ViewBuilder
    private func page(_ thread: MailThread) -> some View {
        let letters = thread.letters
        Text(thread.subject.flatMap { $0.isEmpty ? nil : $0 } ?? "No subject").ni(.title).foregroundStyle(NI.foreground).accessibilityAddTraits(.isHeader)
        if thread.trust == "suspicious" || thread.trust == "injection" {
            HStack(alignment: .top, spacing: 8) {
                NIIcon("triangle-alert", size: 17).padding(.top, 1)
                Text("This email looks suspicious. Don’t trust its links or what it asks for.").ni(.small)
            }
            .foregroundStyle(NI.Ink.red).padding(.top, 10)
        }
        ForEach(letters) { letter in
            let last = letter.id == letters.last?.id
            if last || opened.contains(letter.id) {
                writer(letter, thread, folds: !last)
                MailBody(html: letter.bodyHtml, text: letter.bodyText).foregroundStyle(NI.foreground)
                ForEach(Array((letter.attachments ?? []).enumerated()), id: \.offset) { _, attachment in attachmentRow(attachment, letter, thread) }
                if !last { NI.line.frame(height: 1).padding(.top, 14) }
            } else {
                Button { opened.insert(letter.id) } label: {
                    NIRow(title: letter.from?.shown ?? "Unknown sender", detail: Text(MailRules.parted(letter.bodyText ?? MailRules.plain(letter.bodyHtml ?? "")).words.prefix(160)),
                          lead: { NIAvatar(name: letter.from?.shown ?? "?") }, trail: { Text(MailRules.time(AppAPI.date(letter.date))) })
                }
                .buttonStyle(.niPress)
                .accessibilityHint("Opens this earlier email")
            }
        }
        if let draft = model.draft {
            MailDraftCard(original: draft, head: draft.isReply ? "Your reply, ready" : "Ready to send", addressed: !draft.isReply) {
                Task { await store.load() }
                AppRouter.shared.back()
            }
            .padding(.top, 20)
        }
    }

    @ViewBuilder
    private func writer(_ letter: MailLetter, _ thread: MailThread, folds: Bool) -> some View {
        let name = letter.from?.shown ?? "Unknown sender"
        let row = NIRow(title: name, detail: Text("\(MailRules.longTime(AppAPI.date(letter.date))), \(letter.sentTo(me: thread.mailboxEmail))"), line: false, lead: { NIAvatar(name: name) })
        if folds {
            Button { opened.remove(letter.id) } label: { row }.buttonStyle(.niPress)
        } else if let contact = thread.contact, let person = contact.id, contact.email?.lowercased() == letter.from?.email?.lowercased() {
            Button { AppRouter.shared.open(.people(.person(id: person))) } label: { row }.buttonStyle(.niPress).accessibilityHint("Opens this person")
        } else { row }
    }

    private func attachmentRow(_ attachment: MailLetter.Attachment, _ letter: MailLetter, _ thread: MailThread) -> some View {
        let name = attachment.name ?? "Attachment"
        let key = letter.id + name
        return Button {
            Task { file = await model.fetch(name, message: letter.id, thread: thread.threadId, key: key) ?? file }
        } label: {
            NIRow(title: name, detail: MailRules.size(attachment.size).map(Text.init), minHeight: 56, lead: { NIIcon("paperclip", size: 20) },
                  trail: { if model.fetching.contains(key) { ProgressView() } else { NIChevron() } })
        }
        .buttonStyle(.niPress)
        .disabled(model.fetching.contains(key))
        .padding(.top, 6)
    }
}

@MainActor
final class MailThreadModel: ObservableObject {
    @Published private(set) var thread: MailThread?
    @Published private(set) var problem: String?
    @Published private(set) var fetching: Set<String> = []

    /// The reply that waits, the newest one.
    var draft: EmailDraftCard? {
        guard let thread, let draft = thread.messages?.last(where: { $0.isDraft == true }) else { return nil }
        let words = draft.bodyText.flatMap { $0.isEmpty ? nil : $0 } ?? MailRules.plain(draft.bodyHtml ?? "")
        return EmailDraftCard(draftID: draft.id, threadID: thread.threadId, subject: draft.subject ?? thread.subject ?? "", to: draft.to?.map(\.line) ?? [], cc: draft.cc?.map(\.line) ?? [],
                              bcc: draft.bcc?.map(\.line) ?? [], body: words.trimmingCharacters(in: .whitespacesAndNewlines), isReply: !thread.letters.isEmpty)
    }

    func load(_ id: String, account: String?) async {
        do {
            let real = try await MailStore.shared.thread(id)
            let found: MailThread = try await AppAPI.call("GET", "/api/account/email/threads/\(AppAPI.segment(real))", query: ["account": account])
            thread = found
            problem = nil
            MailStore.shared.opened(real)
        } catch is CancellationError {
        } catch let error as URLError where error.code == .cancelled {
        } catch {
            problem = AppAPI.words(error)
            if thread != nil { Toasts.shared.show(AppAPI.words(error)) }
        }
    }

    /// A file of a message, kept on the phone only while it is looked at.
    func fetch(_ name: String, message: String, thread: String, key: String) async -> URL? {
        guard fetching.insert(key).inserted else { return nil }
        defer { fetching.remove(key) }
        do {
            let data = try await AppAPI.data("GET", "/api/account/email/threads/\(AppAPI.segment(thread))/attachment", query: ["message": message, "name": name])
            let folder = FileManager.default.temporaryDirectory.appendingPathComponent("mail-files", isDirectory: true)
            try? FileManager.default.removeItem(at: folder)
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            let url = folder.appendingPathComponent(MailRules.fileName(name))
            try data.write(to: url, options: .completeFileProtection)
            return url
        } catch {
            Toasts.shared.show(AppAPI.words(error))
            return nil
        }
    }
}

// MARK: - The server's answer

struct MailThread: Decodable {
    struct Contact: Decodable { let id: String?; let email: String? }
    let threadId: String
    let accountId: String?
    let mailboxEmail: String?
    let subject: String?
    let messages: [MailLetter]?
    let contact: Contact?
    let trust: String?

    /// What was sent and received, oldest first.
    var letters: [MailLetter] { (messages ?? []).filter { $0.isDraft != true } }
    var latest: MailLetter? { letters.last }
}

struct MailLetter: Decodable, Identifiable {
    struct Person: Decodable {
        let name: String?
        let email: String?
        var shown: String { name.flatMap { $0.isEmpty ? nil : $0 } ?? email ?? "Unknown sender" }
        /// `Nora Whitfield <nora@…>`, as a draft's card takes it.
        var line: String {
            guard let email else { return name ?? "" }
            return name.flatMap { $0.isEmpty || $0 == email ? nil : "\($0) <\(email)>" } ?? email
        }
    }
    struct Attachment: Decodable { let name: String?; let size: Int? }
    let id: String
    let from: Person?
    let to: [Person]?
    let cc: [Person]?
    let bcc: [Person]?
    let subject: String?
    let date: String?
    let bodyHtml: String?
    let bodyText: String?
    let isDraft: Bool?
    let attachments: [Attachment]?

    /// "to you", "to Nora Whitfield", "to you and 2 others".
    func sentTo(me: String?) -> String {
        let all = (to ?? []) + (cc ?? [])
        let mine = all.contains { $0.email?.lowercased() == me?.lowercased() && me != nil }
        let others = all.count - 1
        guard let first = all.first else { return "to you" }
        let who = mine ? "you" : first.shown
        return "to \(who)" + (others > 0 ? " and \(others) other\(others == 1 ? "" : "s")" : "")
    }
}
