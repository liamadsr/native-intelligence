import SwiftUI

/// Someone the person knows: how to reach them, what is going on now, and what came before.
struct PersonPage: View {
    let id: String
    @State private var person: CRMPerson?
    @State private var deals: [LinkedDeal] = []
    @State private var problem: String?
    @State private var sheet: Sheet?
    @State private var deleting = false
    @ObservedObject private var needs = NeedsYou.shared
    @Environment(\.dismiss) private var dismiss

    private enum Sheet: Identifiable {
        case more, edit, text(CRMTextMessage), share(CRMShared)
        var id: String { switch self { case .more: "more"; case .edit: "edit"; case .text: "text"; case .share: "share" } }
    }

    private var first: String { person.map { LeadWords.first($0.name) } ?? "" }

    var body: some View {
        NIPage(leading: .back, ask: NIAsk(placeholder: person == nil ? "Ask" : "Ask about \(first)", context: person.map { "The person is on the page of the contact \($0.name) (contact id \(id))." }),
               refresh: { await load() }) { EmptyView() } trailing: {
            if person != nil { NIRoundButton(icon: "ellipsis", label: "More") { sheet = .more } }
        } content: {
            if let person { content(person) } else { CRMFirstRead(problem: problem) { await load() } }
        }
        .task {
            await load()
            if crmPreviewShows("PhPersonMore") { sheet = .more }
        }
        .sheet(item: $sheet) { sheet in
            switch sheet {
            case .more: more
            case .edit: if let person { CRMPersonEditor(person: person) { await load() } }
            case .text(let message): CRMMessageSheet(message: message).ignoresSafeArea()
            case .share(let shared): CRMShareSheet(items: shared.items)
            }
        }
        .alert("Delete \(person?.name ?? "this contact")?", isPresented: $deleting) {
            Button("Delete", role: .destructive) { Task { await delete() } }
            Button("Cancel", role: .cancel) {}
        } message: { Text("They go for everyone in this space. This can’t be undone.") }
    }

    @ViewBuilder private func content(_ person: CRMPerson) -> some View {
        HStack(spacing: 16) {
            NIAvatar(name: person.name, size: 60)
            VStack(alignment: .leading, spacing: 0) {
                CRMPageName(text: person.name)
                if let company = person.company, person.jobTitle?.isEmpty != false {
                    Button { AppRouter.shared.open(.people(.company(id: company.id))) } label: { CRMQuietLine(text: company.name ?? "") }.buttonStyle(.niPress)
                } else if !person.line.isEmpty { CRMQuietLine(text: person.line) }
            }
        }
        HStack(spacing: 8) {
            reach("phone", "Call", on: PeopleWords.dial(person.phone) != nil) { CRMReach.call(person.phone) }
            reach("message-circle", "Text", on: PeopleWords.dial(person.phone) != nil) {
                if let number = person.phone, CRMReach.canText(number) { sheet = .text(CRMTextMessage(number: number)) }
            }
            reach("mail", "Email", on: person.email?.isEmpty == false) { AppRouter.shared.open(.mail(.compose(to: person.email, name: person.name))) }
        }
        .padding(.top, 18)
        if let notes = person.notes, !notes.isEmpty { CRMFactBox(text: notes).padding(.top, 18) }
        now(person)
        before(person)
        if let company = person.company {
            NIListHead("Works at")
            CRMOpenRow(title: company.name ?? "Company", route: .people(.company(id: company.id))) { NIIcon("building-2", size: 21).foregroundStyle(NI.Ink.amber) }
        }
    }

    private func reach(_ icon: String, _ label: String, on: Bool, _ action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 8) { NIIcon(icon, size: 18); Text(label) }.frame(maxWidth: .infinity)
        }
        .buttonStyle(NIButtonStyle(kind: .second, height: 36, wide: true))
        .disabled(!on)
        .accessibilityLabel("\(label) \(first)")
        .accessibilityHint(on ? "" : "Nothing to reach them by")
    }

    // MARK: - Now and before

    private func waiting(_ person: CRMPerson) -> [NeedItem] {
        needs.items.filter { item in
            guard item.kind == "draft_email", let to = item.to?.lowercased() else { return false }
            return to == person.name.lowercased() || (person.email.map { to.contains($0.lowercased()) } ?? false)
        }
    }

    @ViewBuilder private func now(_ person: CRMPerson) -> some View {
        let cards = waiting(person), open = deals.filter { $0.status != "won" && $0.status != "lost" }
        let todos = (person.actions ?? []).filter { !["completed", "canceled", "cancelled"].contains($0.statusCategory ?? "") }.prefix(5)
        if !cards.isEmpty || !open.isEmpty || !todos.isEmpty {
            NIListHead("Now")
            ForEach(cards) { item in
                CRMOpenRow(title: item.title, detail: Text(item.status).font(.ni(14, .medium)).foregroundStyle(NI.selectedInk), route: .todo(.needs(id: item.id))) { NISectionIcon(item.section, size: 21) }
            }
            ForEach(open) { deal in
                CRMOpenRow(title: deal.title, detail: deal.stage.map(Text.init), route: .deals(.deal(id: deal.id))) { NIIcon("handshake", size: 21).foregroundStyle(NI.Ink.amber) }
            }
            ForEach(Array(todos)) { todo in
                CRMOpenRow(title: todo.title ?? "To do", detail: AppAPI.date(todo.dueAt).map { Text($0.formatted(.dateTime.weekday(.wide).month(.wide).day())) },
                        route: UUID(uuidString: todo.id).map { .todo(.action(id: $0)) }) { NISectionIcon(.tasks, size: 21) }
            }
        }
    }

    private struct Past: Identifiable {
        let id: String, title: String, detail: String?, at: Date?, route: AppRoute?, isMail: Bool
    }

    private func past(_ person: CRMPerson) -> [Past] {
        let captures = (person.captures ?? []).map { capture in
            Past(id: "c" + capture.id, title: capture.title ?? "Meeting", detail: PeopleWords.length(AppAPI.date(capture.startedAt), AppAPI.date(capture.endedAt)),
                 at: AppAPI.date(capture.startedAt), route: UUID(uuidString: capture.id).map { .captures(.capture(id: $0)) }, isMail: false)
        }
        let mail = (person.emailThreads ?? []).map { thread in
            Past(id: "m" + thread.id, title: "“\(thread.subject.flatMap { $0.isEmpty ? nil : $0 } ?? "No subject")”", detail: thread.needsReply == true ? "Waits for your answer" : nil,
                 at: AppAPI.date(thread.lastMessageAt), route: thread.providerThreadId.map { .mail(.thread(id: $0, account: thread.accountId)) }, isMail: true)
        }
        return (captures + mail).sorted { ($0.at ?? .distantPast) > ($1.at ?? .distantPast) }
    }

    @ViewBuilder private func before(_ person: CRMPerson) -> some View {
        let past = past(person)
        if !past.isEmpty {
            NIListHead("Before")
            ForEach(past) { one in
                CRMOpenRow(title: one.title, detail: one.detail.map(Text.init), trail: one.at.map { PeopleWords.day($0) } ?? "", route: one.route) {
                    if one.isMail { NISectionIcon(.mail, size: 21) } else { NIIcon("audio-lines", size: 21).foregroundStyle(NI.Ink.indigo) }
                }
            }
        }
    }

    // MARK: - More

    private var more: some View {
        NISheet {
            NISheetRow(icon: "pencil", title: "Change the details") { leave { sheet = .edit } }
            NISheetRow(icon: "share", title: "Share the contact") {
                leave {
                    guard let card = try? person?.card() else { return Toasts.shared.show("That contact can’t be shared.") }
                    sheet = .share(CRMShared(items: [card]))
                }
            }
            NISheetRow(icon: "trash-2", title: "Delete") { leave { deleting = true } }
        }
    }

    private func leave(_ then: @escaping @MainActor () -> Void) {
        sheet = nil
        Task { try? await Task.sleep(for: .milliseconds(350)); then() }
    }

    private func load() async {
        do {
            let answer: CRMPersonAnswer = try await AppAPI.call("GET", "/api/account/contacts/\(AppAPI.segment(id))")
            person = answer.contact
            problem = nil
            // The page stands without them.
            if let found = try? await LinkedDeal.on(contact: id) { deals = found }
        } catch {
            problem = AppAPI.words(error)
            if person != nil, !(error is CancellationError) { Toasts.shared.show(AppAPI.words(error)) }
        }
    }

    private func delete() async {
        do {
            let _: AppAPI.Done = try await AppAPI.call("DELETE", "/api/account/contacts/\(AppAPI.segment(id))")
            Toasts.shared.show("Deleted \(person?.name ?? "the contact")")
            dismiss()
        } catch { Toasts.shared.show(AppAPI.words(error)) }
    }
}

/// A contact's details, changed by hand.
struct CRMPersonEditor: View {
    let person: CRMPerson
    let saved: @MainActor () async -> Void
    @State private var name: String
    @State private var email: String
    @State private var phone: String
    @State private var job: String
    @State private var notes: String
    @State private var problem: String?
    @State private var asking = false
    @State private var saving = false
    @Environment(\.dismiss) private var dismiss

    init(person: CRMPerson, saved: @escaping @MainActor () async -> Void) {
        self.person = person
        self.saved = saved
        _name = State(initialValue: person.fullName ?? "")
        _email = State(initialValue: person.email ?? "")
        _phone = State(initialValue: person.phone ?? "")
        _job = State(initialValue: person.jobTitle ?? "")
        _notes = State(initialValue: person.notes ?? "")
    }

    var body: some View {
        VStack(spacing: 0) {
            NITopBar(leading: .close, leave: { if !changes.isEmpty { asking = true } else { dismiss() } }) { NIBarTitle("Details") } trailing: {
                NIRoundButton(icon: "check", label: "Keep the changes", fill: NI.primary, ink: NI.onPrimary) { Task { await save() } }
                    .opacity(saving ? 0.4 : 1)
            }
            .padding(.top, 12)
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    if let problem { Text(problem).ni(.small).foregroundStyle(NI.Ink.red) }
                    NIField(label: "Name", text: $name).textContentType(.name)
                    NIField(label: "Email", text: $email).textContentType(.emailAddress).keyboardType(.emailAddress).textInputAutocapitalization(.never).autocorrectionDisabled()
                    NIField(label: "Phone", text: $phone).textContentType(.telephoneNumber).keyboardType(.phonePad)
                    NIField(label: "What they do", text: $job).textContentType(.jobTitle)
                    VStack(alignment: .leading, spacing: 6) {
                        Text("Notes").ni(.small).foregroundStyle(NI.quiet)
                        TextField("", text: $notes, axis: .vertical).font(.ni(16)).lineLimit(3...12)
                            .padding(14).background(NI.muted, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
                            .accessibilityLabel("Notes")
                    }
                }
                .padding(.horizontal, 20).padding(.vertical, 10)
            }
        }
        .foregroundStyle(NI.foreground)
        .presentationBackground(NI.background)
        .presentationCornerRadius(32)
        .interactiveDismissDisabled(!changes.isEmpty)
        .asksBeforeLeaving($asking) { dismiss() }
    }

    /// Only what was changed, so a change made elsewhere meanwhile stays.
    private var changes: [String: Any] {
        var changes: [String: Any] = [:]
        func put(_ key: String, _ now: String, _ before: String?) {
            let now = now.trimmingCharacters(in: .whitespacesAndNewlines)
            if now != (before ?? "") { changes[key] = now.isEmpty ? NSNull() : now }
        }
        put("full_name", name, person.fullName)
        if changes["full_name"] != nil {
            let parts = name.split(separator: " ", maxSplits: 1).map(String.init)
            changes["first_name"] = parts.first ?? NSNull()
            changes["last_name"] = parts.count > 1 ? parts[1] : NSNull()
        }
        put("email", email, person.email)
        put("phone", phone, person.phone)
        put("job_title", job, person.jobTitle)
        put("notes", notes, person.notes)
        return changes
    }

    private func save() async {
        guard !saving else { return }
        let changes = changes
        guard !changes.isEmpty else { return dismiss() }
        guard !name.trimmingCharacters(in: .whitespaces).isEmpty else { problem = "They need a name."; return }
        saving = true
        defer { saving = false }
        do {
            let _: AppAPI.Done = try await AppAPI.call("PATCH", "/api/account/contacts/\(AppAPI.segment(person.id))", body: changes)
            await saved()
            dismiss()
        } catch { problem = AppAPI.words(error) }
    }
}
