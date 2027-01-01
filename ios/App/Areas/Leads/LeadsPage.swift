import SwiftUI

/// Everyone who got in touch, by whose turn it is.
struct LeadsPage: View {
    enum Shown: Hashable { case open, booked, closed }
    @State var shown: Shown = .open
    @State var adding = false
    @State private var answer: LeadList?
    @State private var problem: String?
    @ObservedObject private var sends = LeadSends.shared

    private var leads: [LeadRow] { answer?.leads ?? [] }
    private func group(_ name: String) -> [LeadRow] { leads.filter { $0.group == name } }

    var body: some View {
        NIPage("Leads", ask: NIAsk(placeholder: "Ask about your leads", context: "The person is on the Leads page."), refresh: { await load() }) {
            NIRoundButton(icon: "plus", label: "Add a lead") { adding = true }
        } content: {
            if answer != nil && leads.isEmpty { NoLeads() } else { board }
        }
        .task { await load() }
        .onChange(of: sends.settled) { Task { await load() } }
        .sheet(isPresented: $adding) {
            CRMSayItSheet(question: "Who is it?", example: "Bea at the bookstore, flowers for a reading") { await add($0) }
        }
        .onAppear { if crmPreviewShows("PhNewLead") { adding = true } }
    }

    @ViewBuilder private var board: some View {
        let open = group("yours").count + group("theirs").count
        NISegments(options: [(.open, open > 0 ? "Open, \(open)" : "Open"), (.booked, group("booked").isEmpty ? "Booked" : "Booked, \(group("booked").count)"), (.closed, "Closed")],
                   selection: $shown)
        if answer == nil { CRMFirstRead(problem: problem) { await load() } } else { list }
    }

    @ViewBuilder private var list: some View {
        switch shown {
        case .open:
            let yours = group("yours"), theirs = group("theirs")
            if yours.isEmpty && theirs.isEmpty {
                NIEmpty(title: "Nobody is waiting", detail: "When someone new gets in touch, they come here.")
            }
            if !yours.isEmpty {
                NIListHead("Your turn", count: yours.count)
                ForEach(yours) { row($0, line2: [LeadWords.source($0.source), AppAPI.date($0.lastContactAt).map { LeadWords.day($0) }], trail: LeadWords.waited(since: AppAPI.date($0.waitingSince)), isNew: true) }
            }
            if !theirs.isEmpty {
                NIListHead("Their turn", count: theirs.count)
                ForEach(theirs) { row($0, line2: [LeadWords.followUp(AppAPI.date($0.nextFollowupAt))], trail: nil) }
            }
        case .booked:
            let booked = group("booked")
            if booked.isEmpty { NIEmpty(title: "Nothing booked yet") }
            Color.clear.frame(height: 8)
            ForEach(booked) { row($0, line2: [], trail: AppAPI.date($0.bookedFor ?? $0.bookedAt).map { $0.formatted(.dateTime.month(.abbreviated).day()) }) }
        case .closed:
            let closed = group("closed")
            if closed.isEmpty { NIEmpty(title: "Nothing closed yet") }
            Color.clear.frame(height: 8)
            ForEach(closed) { row($0, line2: [], trail: AppAPI.date($0.lastContactAt).map { $0.formatted(.dateTime.month(.abbreviated).day()) }) }
        }
    }

    private func row(_ lead: LeadRow, line2: [String?], trail: String?, isNew: Bool = false) -> some View {
        Button { AppRouter.shared.open(.leads(.lead(id: lead.id))) } label: {
            LeadRowView(lead: lead, second: line2.compactMap { $0 }.joined(separator: ", "), trail: sends.going.contains(lead.id) ? "Sending" : trail, isNew: isNew)
        }
        .buttonStyle(.niPress)
    }

    private func load() async {
        do {
            answer = try await AppAPI.call("GET", "/api/account/leads")
            problem = nil
        } catch {
            problem = AppAPI.words(error)
            if answer != nil, !(error is CancellationError) { Toasts.shared.show(AppAPI.words(error)) }
        }
    }

    private func add(_ words: String) async -> String? {
        let said = SpokenLead(words)
        guard !said.name.isEmpty else { return "Start with their name." }
        var body: [String: Any] = ["name": said.name]
        if let email = said.email { body["email"] = email }
        if let phone = said.phone { body["phone"] = phone }
        if let request = said.request { body["request"] = request }
        struct Made: Decodable { let contactId: String? }
        do {
            let made: Made = try await AppAPI.call("POST", "/api/account/leads", body: body)
            Toasts.shared.show("Added \(said.name)")
            shown = .open
            await load()
            if let id = made.contactId {
                // After the sheet is down.
                Task { try? await Task.sleep(for: .milliseconds(400)); AppRouter.shared.open(.leads(.lead(id: id))) }
            }
            return nil
        } catch let error as URLError where error.code != .notConnectedToInternet {
            await load()
            return "The answer got lost. Look whether it’s in the list before you add it again."
        } catch { return AppAPI.words(error) }
    }
}

/// Before the first one: what brings people here, and the two ways to open the door.
private struct NoLeads: View {
    var body: some View {
        VStack(spacing: 0) {
            Text("No leads yet").ni(.title).foregroundStyle(NI.foreground).accessibilityAddTraits(.isHeader)
            Text("People who call, write or fill in your form show up here.")
                .ni(.sub).foregroundStyle(NI.quiet).multilineTextAlignment(.center).frame(maxWidth: 300).padding(.top, 2)
            VStack(spacing: 10) {
                // Nothing on the phone sets this up yet: it starts a talk about it, as drawn.
                way("phone-incoming", "Let \(TeamChatStore.shared.agentName) answer the phone") {
                    AgentCall.shared.start(about: "The person wants you to answer the business’s phone, and has no leads yet.")
                }
                way("globe", "Put a form on the website") { AppRouter.shared.open(.grow(.website)) }
            }
            .padding(.top, 26)
        }
        .frame(maxWidth: .infinity)
        .padding(.top, 160)
    }

    private func way(_ icon: String, _ title: String, _ press: @escaping () -> Void) -> some View {
        Button(action: press) {
            HStack(spacing: 8) { NIIcon(icon, size: 18); Text(title) }.frame(maxWidth: .infinity)
        }
        .buttonStyle(.niSecond)
    }
}

/// Taller than a plain row: what they want, then how and when they got in touch.
private struct LeadRowView: View {
    let lead: LeadRow
    let second: String
    let trail: String?
    let isNew: Bool

    var body: some View {
        HStack(alignment: .top, spacing: 14) {
            NIAvatar(name: lead.name)
            VStack(alignment: .leading, spacing: 1) {
                HStack(spacing: 8) {
                    Text(lead.name).ni(isNew ? .bodyStrong : .bodyMedium).multilineTextAlignment(.leading)
                    if isNew { Circle().fill(NI.unread).frame(width: 8, height: 8).accessibilityLabel("Your turn") }
                }
                Group {
                    if let request = lead.request, !request.isEmpty { Text(request).lineLimit(2) }
                    if !second.isEmpty { Text(second).lineLimit(1) }
                }
                .ni(.small).foregroundStyle(NI.quiet).multilineTextAlignment(.leading)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            if let trail { Text(trail).font(.ni(13)).foregroundStyle(NI.quiet).padding(.top, 2) }
        }
        .foregroundStyle(NI.foreground)
        .padding(.vertical, 10)
        .frame(minHeight: 64, alignment: .top)
        .overlay(alignment: .bottom) { NI.line.frame(height: 1) }
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}
