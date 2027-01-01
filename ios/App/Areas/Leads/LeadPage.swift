import SwiftUI

/// Someone who got in touch: what they want, and the reply that waits for the person's press.
struct LeadPage: View {
    let id: String
    @State private var lead: LeadDetail?
    @State private var who: CRMPerson?
    @State private var read = false
    @State private var problem: String?
    @State private var sheet: Sheet?
    @State private var busy = false
    @State private var askingAgain = false
    @ObservedObject private var sends = LeadSends.shared

    private enum Sheet: Identifiable {
        case more, edit, text(CRMTextMessage)
        var id: String { switch self { case .more: "more"; case .edit: "edit"; case .text: "text" } }
    }

    private var path: String { "/api/account/leads/\(AppAPI.segment(id))" }
    private var name: String { who?.name ?? "Someone new" }
    private var first: String { LeadWords.isNamed(name) ? LeadWords.first(name) : "them" }
    private var agent: String { TeamChatStore.shared.agentName }
    private var phone: String? { [lead?.phone, who?.phone].compactMap { $0 }.first { !$0.isEmpty } }

    var body: some View {
        NIPage(leading: .back, ask: NIAsk(placeholder: lead?.group == "yours" ? "Tell \(agent) what to say" : "Ask about \(LeadWords.isNamed(name) ? first : "this lead")",
                                          context: "The person is on the page of the lead \(name) (contact id \(id))."), refresh: { await load() }) { EmptyView() } trailing: {
            if phone != nil { NIRoundButton(icon: "phone", label: "Call \(first)") { CRMReach.call(phone) } }
            NIRoundButton(icon: "ellipsis", label: "More") { sheet = .more }
        } content: {
            if !read { CRMFirstRead(problem: problem) { await load() } }
            else if let lead { content(lead) }
            else {
                CRMPageName(text: name)
                NIEmpty(title: "Not a lead any more")
                Button("See the contact") { AppRouter.shared.open(.people(.person(id: id))) }.buttonStyle(.niSecond)
            }
        }
        .task {
            await load()
            if crmPreviewShows("PhLeadMore") { sheet = .more }
        }
        .task(id: lead?.writing) {
            // A reply is being written: it comes in by itself.
            while lead?.writing == true, !Task.isCancelled {
                try? await Task.sleep(for: .seconds(10))
                if !Task.isCancelled { await load() }
            }
        }
        .onChange(of: sends.settled) { Task { await load() } }
        .sheet(item: $sheet) { sheet in
            switch sheet {
            case .more: more
            case .edit: CRMWordsEditor(words: lead?.reply?.text ?? "") { await keep($0) }
            case .text(let message): CRMMessageSheet(message: message) { Task { await answered() } }.ignoresSafeArea()
            }
        }
        .alert("Send it again?", isPresented: $askingAgain) {
            Button("Send again") { go() }
            Button("Cancel", role: .cancel) {}
        } message: { Text("It went out once, and nobody knows whether it arrived. \(name) could get it twice.") }
    }

    // MARK: - The page

    @ViewBuilder private func content(_ lead: LeadDetail) -> some View {
        CRMPageName(text: name)
        CRMQuietLine(text: LeadWords.lastInTouch(lead.lastSource ?? lead.source, AppAPI.date(lead.lastContactAt))).padding(.top, 2)
        if lead.group == "yours", let question = question(lead) {
            Text(question).font(.ni(18, .semibold)).lineSpacing(3).padding(.top, 20).accessibilityAddTraits(.isHeader)
        }
        if let request = lead.request, !request.isEmpty { Text(request).ni(.body).textSelection(.enabled).padding(.top, lead.group == "yours" ? 4 : 16) }
        if let quote = lead.quote, !quote.isEmpty { CRMQuietLine(text: "From your website: \(quote)").padding(.top, 4) }
        if let failed = lead.failed, lead.reply != nil, lead.group == "yours" {
            CRMFactBox(text: LeadWords.failure(failed, to: lead.reply?.to)).padding(.top, 14)
        }
        if lead.group == "yours" { reply(lead).padding(.top, 16) }
        if let other = lead.maybeSameAs { same(other).padding(.top, 14) }
        VStack(spacing: 0) {
            if let at = AppAPI.date(lead.booking?.at) {
                NIRow(title: lead.booking?.what ?? "Booked", detail: Text(at.formatted(.dateTime.weekday(.wide).month(.wide).day().hour().minute())), lead: { NIIcon("calendar-check", size: 20) })
            }
            if let deal = lead.deal {
                CRMOpenRow(title: deal.name ?? "Deal", detail: Text([deal.stage, deal.value.map { DealMoney(amount: $0, currency: deal.currency ?? "USD").words }].compactMap { $0 }.joined(separator: ", ")),
                        route: .deals(.deal(id: deal.id))) { NIIcon("handshake", size: 20) }
            }
        }
        .padding(.top, 8)
    }

    private func question(_ lead: LeadDetail) -> String? {
        let named = LeadWords.isNamed(name)
        guard let reply = lead.reply else { return lead.writing == true ? nil : "It’s your turn to answer \(first)" }
        if reply.kind == "copy" { return named ? "\(first)’s reply is ready to send from your phone" : "The reply is ready to send from your phone" }
        if reply.needsInput == true { return "Fill in the reply to \(first)" }
        return "\(reply.kind == "text" ? "Text" : "Email") \(first) this reply?"
    }

    @ViewBuilder private func reply(_ lead: LeadDetail) -> some View {
        if sends.going.contains(id) {
            NIFold(icon: "check", title: "Going to \(first)", detail: sends.canUndo(id) ? "You can still undo it" : nil)
                .overlay(alignment: .trailing) {
                    if sends.canUndo(id) {
                        Button("Undo") { Toasts.shared.clear(); sends.undo(id) }
                            .font(.ni(15, .semibold)).foregroundStyle(NI.foreground).frame(minHeight: 44).padding(.trailing, 16)
                    }
                }
        } else if lead.writing == true {
            NICardFrame {
                HStack(spacing: 12) {
                    iOSAgentOrb(status: .working, size: 28)
                    Text("\(agent) is writing a reply").ni(.bodyMedium)
                    Spacer(minLength: 0)
                    if lead.mine != false { Button("Stop") { Task { await ask("DELETE", "/reply") } }.font(.ni(15, .semibold)).frame(minHeight: 44) }
                }
            }
        } else if let reply = lead.reply { card(reply, lead) }
        else {
            HStack(spacing: 8) {
                Button("I answered") { Task { await answered() } }.buttonStyle(.niCard(.second))
                if lead.mine != false { Button(busy ? "Writing" : "Write a reply") { Task { await ask("POST", "/reply") } }.buttonStyle(.niCard(.primary)) }
            }
            .disabled(busy)
        }
    }

    private func card(_ reply: LeadDetail.Reply, _ lead: LeadDetail) -> some View {
        NICardFrame {
            if reply.kind == "email" { NICardHead(section: .mail, text: "Email to \(reply.to ?? first)" + (reply.cc.map { ", copy to \($0)" } ?? "")) }
            else { NICardHead(icon: "message-circle", text: reply.kind == "text" ? "Text to \(reply.to ?? first)" : "Your words to \(first)") }
            Text(reply.text ?? "").ni(.body).textSelection(.enabled).padding(.top, 2)
            HStack(spacing: 8) {
                Button("Edit") { sheet = .edit }.buttonStyle(.niCard(.second))
                if reply.kind == "copy" {
                    if let number = phone {
                        Button("Text it") { if CRMReach.canText(number) { sheet = .text(CRMTextMessage(number: number, words: reply.text ?? "")) } }.buttonStyle(.niCard(.primary))
                    } else {
                        Button("Copy") { UIPasteboard.general.string = reply.text; Toasts.shared.show("Copied") }.buttonStyle(.niCard(.primary))
                    }
                } else {
                    Button("Send") { if reply.maybeSent == true { askingAgain = true } else { go() } }
                        .buttonStyle(.niCard(.primary)).disabled(reply.needsInput == true)
                }
            }
            .padding(.top, 14)
            if let why = why(reply, lead) {
                HStack(alignment: .top, spacing: 8) {
                    NIIcon("hand", size: 17)
                    Text(why).ni(.small)
                }
                .foregroundStyle(NI.quiet)
                .padding(.top, 12)
            }
        }
    }

    private func why(_ reply: LeadDetail.Reply, _ lead: LeadDetail) -> String? {
        if reply.maybeSent == true { return "It went out once, and nobody knows whether it arrived." }
        if reply.stale == true { return "They wrote again after you changed this. Read it once more." }
        if reply.needsInput == true { return "There is a part only you can fill in. Press Edit." }
        guard lead.answeredAt == nil, reply.kind != "copy" else { return nil }
        return LeadWords.isNamed(name) ? "\(first) is new, so this needs your press." : "They’re new, so this needs your press."
    }

    private func same(_ other: LeadDetail.Other) -> some View {
        NICardFrame {
            NICardHead(icon: "users", text: "Maybe the same person")
            Text("Is this \(other.name ?? "someone you know")?").ni(.body).padding(.top, 2)
            if let evidence = other.evidence, !evidence.isEmpty { Text(evidence.joined(separator: ". ")).ni(.small).foregroundStyle(NI.quiet).padding(.top, 2) }
            HStack(spacing: 8) {
                Button("Someone else") { Task { await change(["maybe_same_as": NSNull()]) } }
                Button("The same") { Task { await merge(other) } }
            }
            .buttonStyle(.niCard(.second))
            .padding(.top, 14)
        }
    }

    private var more: some View {
        NISheet {
            if lead?.group == "yours" { NISheetRow(icon: "check", title: "I answered") { leave { await answered() } } }
            if let won = lead?.stages?.first(where: { $0.kind == "won" })?.name, lead?.group != "booked" {
                NISheetRow(icon: "calendar-check", title: "Mark it as booked") { leave { await move(to: won, saying: "\(name) is booked") } }
            }
            NISheetRow(icon: "user", title: "See the contact") { leave { AppRouter.shared.open(.people(.person(id: id))) } }
            if let lost = lead?.stages?.first(where: { $0.kind == "lost" })?.name, lead?.group != "closed" {
                NISheetRow(icon: "x", title: "Not a fit") { leave { await move(to: lost, saying: "Closed \(name)") } }
            }
        }
    }

    // MARK: - What the presses do

    private func leave(_ then: @escaping @MainActor () async -> Void) {
        sheet = nil
        Task { try? await Task.sleep(for: .milliseconds(350)); await then() }
    }

    private func load() async {
        do {
            async let detail: LeadAnswer = AppAPI.call("GET", path)
            async let contact: CRMPersonAnswer = AppAPI.call("GET", "/api/account/contacts/\(AppAPI.segment(id))")
            let (answer, person) = try await (detail, contact)
            lead = answer.lead
            who = person.contact
            read = true
            problem = nil
        } catch {
            problem = AppAPI.words(error)
            if read, !(error is CancellationError) { Toasts.shared.show(AppAPI.words(error)) }
        }
    }

    private func go() {
        guard let reply = lead?.reply else { return }
        LeadSends.shared.send(reply, to: id, name: name)
    }

    /// Writes, stops or marks, and shows the lead as it then is.
    @discardableResult
    private func ask(_ method: String, _ end: String, _ body: [String: Any]? = nil) async -> String? {
        busy = true
        defer { busy = false }
        do {
            let answer: LeadAnswer = try await AppAPI.call(method, path + end, body: body)
            if let now = answer.lead { lead = now } else { await load() }
            return nil
        } catch {
            if body == nil { Toasts.shared.show(AppAPI.words(error)) }
            return AppAPI.words(error)
        }
    }

    private func answered() async {
        if await ask("POST", "/answered") == nil { Toasts.shared.show("It’s their turn now") }
        await load()
    }

    private func change(_ body: [String: Any]) async { if let problem = await ask("PATCH", "", body) { Toasts.shared.show(problem) } }

    private func keep(_ words: String) async -> String? {
        let words = words.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !words.isEmpty else { return "There is nothing in it." }
        guard let draft = lead?.reply?.draftId else { return await ask("PATCH", "", ["reply_text": words]) }
        do {
            // No HTML: the send makes it from these words.
            let _: AppAPI.Done = try await AppAPI.call("PATCH", "/api/account/email/drafts/\(AppAPI.segment(draft))", body: ["body_text": words, "body_html": NSNull()])
            await load()
            return nil
        } catch { return AppAPI.words(error) }
    }

    private func move(to stage: String, saying words: String) async {
        let before = lead?.deal?.stage
        if let problem = await ask("PATCH", "", ["stage": stage]) { return Toasts.shared.show(problem) }
        Toasts.shared.show(words, undo: before.map { before in { await change(["stage": before]) } })
    }

    private func merge(_ other: LeadDetail.Other) async {
        let target = "/api/account/contacts/\(AppAPI.segment(other.id))/merge"
        let here = AppRouter.shared.path
        do {
            let _: AppAPI.Done = try await AppAPI.call("POST", target, body: ["source_id": id])
            if AppRouter.shared.path == here {
                AppRouter.shared.back()
                AppRouter.shared.open(.people(.person(id: other.id)))
            }
            Toasts.shared.show("They’re one contact now") { [id] in
                struct Merges: Decodable {
                    struct Merge: Decodable { let id: String; let sourceContactId: String?; let undoneAt: String? }
                    let merges: [Merge]
                }
                do {
                    let done: Merges = try await AppAPI.call("GET", target)
                    guard let merge = done.merges.first(where: { $0.sourceContactId == id && $0.undoneAt == nil }) else { return }
                    let _: AppAPI.Done = try await AppAPI.call("DELETE", target, query: ["merge_id": merge.id])
                    Toasts.shared.show("They’re two contacts again")
                } catch { Toasts.shared.show(AppAPI.words(error)) }
            }
        } catch { Toasts.shared.show(AppAPI.words(error)) }
    }
}
