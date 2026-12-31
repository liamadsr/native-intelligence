import SwiftUI

struct OutreachPage: View {
    @StateObject private var load = KeptLoad { try await GrowAPI.outreach() }
    @State var adding = false
    @State private var starting: String?

    var body: some View {
        NIPage("Outreach", ask: NIAsk(placeholder: "Who should we reach?", context: context), refresh: { await load.refresh() }) {
            NIRoundButton(icon: "plus", label: "Start something new") { adding = true }
        } content: {
            KeptContent(load) { now in
                if now.going.isEmpty, now.waiting.isEmpty, now.other.isEmpty, now.lists.isEmpty {
                    NIEmpty(title: "Nobody is being written to.", detail: "Say who you would like to reach.")
                }
                if !now.going.isEmpty {
                    NIListHead("Going out now", count: now.going.count).firstOnPage()
                    ForEach(now.going, id: \.sequence.id) { one in
                        open(.list(id: one.sequence.id), one.sequence.name, "\(one.progress). \(one.answered) answered.", icon: true)
                    }
                }
                if !now.waiting.isEmpty {
                    NIListHead("Wants your yes", count: now.waiting.count).firstOnPage(now.going.isEmpty)
                    ForEach(now.waiting, id: \.sequence.id) { card($0).padding(.bottom, 12) }
                }
                if !now.lists.isEmpty {
                    NIListHead("People to write to", count: now.lists.count)
                    ForEach(now.lists) { open(.people(id: $0.id, name: $0.name), $0.name, $0.line) }
                }
                if !now.other.isEmpty {
                    NIListHead("Not going out", count: now.other.count)
                    ForEach(now.other) { one in
                        open(.list(id: one.id), one.name, "\(one.status == "paused" ? "Paused" : one.status == "active" ? "Going out" : "A draft"), \(GrowRules.people(one.enrollmentCounts?.total ?? 0))")
                    }
                }
            }
        }
        .sheet(isPresented: $adding) {
            SayWhatSheet(question: "Who would you like to reach?", examples: ["Hotels within ten miles", "Everyone who ordered for Valentine’s"]) { words in
                await AskAnywhere.shared.send(words, context: "I want to reach new people by email. Find who I describe and draft the first email. Don’t start sending: I press that myself in Outreach.")
            }
        }
    }

    private func open(_ route: GrowRoute, _ name: String, _ detail: String, icon: Bool = false) -> some View {
        Button { AppRouter.shared.open(.grow(route)) } label: {
            if icon {
                NIRow(title: name, detail: Text(detail)) { NISectionIcon(.outreach, size: 22).frame(maxHeight: .infinity, alignment: .top) }
                    .fixedSize(horizontal: false, vertical: true)
            } else { NIRow(title: name, detail: Text(detail)) }
        }
        .buttonStyle(.niPress)
    }

    private func card(_ one: EmailRoundFull) -> some View {
        let first = one.emails.first
        return NICardFrame {
            NICardHead(section: .outreach, text: "First email, to \(GrowRules.people(one.waiting))")
            Text(one.sequence.name).ni(.bodyStrong)
            if let subject = first?.subject, !subject.isEmpty { Text(GrowRules.blanks(subject)).ni(.small).foregroundStyle(NI.quiet).padding(.top, 2) }
            Text(GrowRules.blanks(first?.body ?? "")).ni(.body).lineLimit(12).textSelection(.enabled).padding(.top, 8)
            if one.emails.count > 1 {
                Text("Then \(one.emails.count - 1) more, to those who don’t answer.").ni(.small).foregroundStyle(NI.quiet).padding(.top, 10)
            }
            if one.withOwnWords > 0 {
                Text("\(GrowRules.people(one.withOwnWords)) \(one.withOwnWords == 1 ? "gets" : "get") words of their own instead. They are on the computer.").ni(.small).foregroundStyle(NI.quiet).padding(.top, 10)
            }
            HStack(spacing: 8) {
                Button("Edit") { AskDrafts.shared.offered = "In “\(one.sequence.name)”, change the first email: " }.buttonStyle(.niCard(.second))
                Button("Start sending") { start(one) }.buttonStyle(.niCard(.primary))
                    .disabled(starting != nil)
                    .accessibilityHint("Sends to \(GrowRules.people(one.waiting))")
            }
            .padding(.top, 14)
        }
    }

    private func start(_ one: EmailRoundFull) {
        let id = one.sequence.id
        guard starting == nil else { return }
        starting = id
        Task {
            do {
                // The yes is to what the card shows: when that changed since, it is shown again first.
                guard try await GrowAPI.round(id).agreed == one.agreed else {
                    await load.refresh()
                    starting = nil
                    return Toasts.shared.show("This changed since you opened it. Look again, then press Start sending.")
                }
                let count = try await GrowAPI.launch(id) ?? one.waiting
                Toasts.shared.show("Started, to \(GrowRules.people(count)).") {
                    do { try await GrowAPI.pause(id) } catch { Toasts.shared.show(AppAPI.words(error)) }
                    await load.refresh()
                }
            } catch { Toasts.shared.show(AppAPI.words(error)) }
            await load.refresh()
            starting = nil
        }
    }

    private var context: String {
        guard let now = load.value else { return "The person is on the Outreach page." }
        let all = now.going.map(\.sequence) + now.waiting.map(\.sequence) + now.other
        return "The person is on the Outreach page. Rounds of email: \(all.prefix(20).map { "\($0.name) (sequence id \($0.id), \($0.status ?? ""))" }.joined(separator: "; ")). Starting to send is their press on this page, not yours."
    }
}

struct OutreachListPage: View {
    let id: String
    @StateObject private var load: KeptLoad<EmailRoundFull>
    @State private var busy = false

    init(id: String) {
        self.id = id
        _load = StateObject(wrappedValue: KeptLoad { try await GrowAPI.round(id) })
    }

    var body: some View {
        NIPage(leading: .back, ask: NIAsk(placeholder: "Ask, or change it", context: "The person is on the page of the round of emails “\(load.value?.sequence.name ?? "")” (sequence id \(id))."),
               refresh: { await load.refresh() }) { EmptyView() } trailing: { EmptyView() } content: {
            KeptContent(load) { one in
                PageHeading(title: one.sequence.name, detail: one.sequence.status == "paused" ? "\(one.progress). Paused." : one.progress)
                let people = one.people
                section("Answered", people.filter { $0.exitReason == "replied" })
                section("No answer yet", people.filter { $0.exitReason != "replied" && $0.exitReason != "failed" && $0.exitReason != "opted_out" && $0.written })
                section("Not written to yet", people.filter { $0.status == "active" && !$0.written })
                section("Asked not to be written to", people.filter { $0.exitReason == "opted_out" })
                section("Didn’t arrive", people.filter { $0.exitReason == "failed" })
                if people.isEmpty { Text("Nobody is on it yet.").ni(.body).foregroundStyle(NI.quiet).padding(.top, 14) }
                if one.sequence.status == "active" {
                    Button("Pause it") { turn(on: false) }.buttonStyle(.niSecond).disabled(busy).padding(.top, 20)
                } else if one.sequence.status == "paused" {
                    Button("Start again") { turn(on: true) }.buttonStyle(.niSecond).disabled(busy).padding(.top, 20)
                        .accessibilityHint("Emails go out again to \(GrowRules.people(one.waiting))")
                }
            }
        }
    }

    @ViewBuilder private func section(_ title: String, _ people: [EmailRoundFull.Person]) -> some View {
        if !people.isEmpty {
            NIListHead(title, count: people.count)
            ForEach(people) { one in
                let row = NIRow(title: one.name, detail: line(one)) { NIAvatar(name: one.name, size: 40) }
                if let contact = one.contactId {
                    Button { AppRouter.shared.open(.people(.person(id: contact))) } label: { row }.buttonStyle(.niPress)
                } else { row }
            }
        }
    }

    private func line(_ one: EmailRoundFull.Person) -> Text? {
        let day = AppAPI.date(one.updatedAt).map { $0.formatted(.dateTime.month(.wide).day()) }
        if one.exitReason == "replied" { return Text(day.map { "Answered \($0). It is in your mail." } ?? "Answered. It is in your mail.") }
        if one.written { return Text(day.map { "Written to on \($0)" } ?? "Written to") }
        return one.contactEmail.map(Text.init)
    }

    private func turn(on: Bool) {
        busy = true
        Task {
            do {
                if on { try await GrowAPI.resume(id) } else { try await GrowAPI.pause(id) }
                Toasts.shared.show(on ? "Going out again." : "Paused. Nothing more goes out.")
                await load.refresh()
            } catch { Toasts.shared.show(AppAPI.words(error)) }
            busy = false
        }
    }
}

struct PeopleToWritePage: View {
    let id: String
    let name: String
    @StateObject private var load: KeptLoad<[FoundEntry]>

    init(id: String, name: String) {
        self.id = id
        self.name = name
        _load = StateObject(wrappedValue: KeptLoad { try await GrowAPI.people(id) })
    }

    var body: some View {
        NIPage(leading: .back, ask: NIAsk(placeholder: "Ask, or change it", context: "The person is looking at the list of people to write to “\(name)” (prospect list id \(id))."),
               refresh: { await load.refresh() }) { EmptyView() } trailing: { EmptyView() } content: {
            KeptContent(load) { found in
                let mail = found.filter { $0.candidate?.email?.isEmpty == false }.count
                PageHeading(title: name, detail: found.isEmpty ? "Nobody found yet" : "\(found.count) found, \(mail) with an email").padding(.bottom, 10)
                ForEach(found) { one in
                    let who = one.candidate?.name ?? one.candidate?.domain ?? "Someone"
                    NIRow(title: who, detail: one.line.isEmpty ? nil : Text(one.line)) { NIAvatar(name: who, size: 40) }
                }
            }
        }
    }
}
