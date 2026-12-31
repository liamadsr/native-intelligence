import SwiftUI

/// An event: when, where, with whom, and what it is for.
struct CalendarEventPage: View {
    let id: String
    let day: Date
    @ObservedObject private var store = CalendarStore.shared
    @ObservedObject private var asked = AskAnywhere.shared
    @StateObject private var about = CalendarAbout()
    @State private var sheet: Sheet?
    @State private var next: Sheet?
    @State private var asking = false
    @State private var mapOpen = false
    @Environment(\.openURL) private var openURL
    @Environment(\.dynamicTypeSize) private var size

    enum Sheet: Identifiable { case more, time; var id: Self { self } }

    var body: some View {
        let event = store.event(id, near: day)
        NIPageFrame(ask: ask(event)) { EmptyView() } trailing: {
            if let event, store.canChange(event) || event.htmlLink != nil { NIRoundButton(icon: "ellipsis", label: "More") { sheet = .more } }
        } content: {
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    if let event { page(event) }
                    else if let problem = store.problem { NILoadFailed(message: problem) { Task { await store.load(day) } } }
                    else if store.has(day) { NIEmpty(title: "This event isn’t there any more") }
                    else { ProgressView().frame(maxWidth: .infinity).padding(.top, 60) }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 20).padding(.top, 6).padding(.bottom, 20)
            }
            .scrollIndicators(.hidden)
            .scrollDismissesKeyboard(.interactively)
            .refreshable { await store.load(day) }
            .safeAreaInset(edge: .bottom, spacing: 0) { if let event { pair(event) } }
        }
        .task {
            await store.load(day)
            if let event = store.event(id, near: day) { await about.load(event) }
            #if DEBUG
            sheet = ["PhNewTime": .time, "PhEvMore": .more][PreviewServer.value("-previewPage") ?? ""]
            mapOpen = PreviewServer.value("-previewPage") == "PhMap"
            #endif
        }
        .onChange(of: asked.answer) { _, answer in if answer == nil { Task { await store.load(day) } } }
        .sheet(item: $sheet, onDismiss: follow) { shown in
            if let event {
                switch shown {
                case .more: CalendarMoreSheet(event: event) { chosen in choose(chosen, event) }
                case .time: CalendarTimeSheet(event: event) { span in Task { _ = await store.move(event, to: span) } }
                }
            }
        }
        .confirmationDialog("Call off “\(event?.name ?? "")”?", isPresented: $asking, titleVisibility: .visible) {
            Button("Call it off", role: .destructive) {
                guard let event else { return }
                let here = AppRouter.shared.path
                Task { if await store.callOff(event) { AppRouter.shared.back(from: here) } }
            }
            Button("Keep it", role: .cancel) {}
        } message: {
            Text(event.map { $0.guests.isEmpty ? "It comes off your calendar. This can’t be undone." : $0.provider == "microsoft" ? "Outlook tells everyone who is invited. This can’t be undone." : "It comes off everyone’s calendar without an email, so tell them yourself. This can’t be undone." } ?? "")
        }
        .fullScreenCover(isPresented: $mapOpen) { if let event, let place = event.place { CalendarMapPage(place: place) } }
    }

    // MARK: - What it says

    @ViewBuilder
    private func page(_ event: CalendarEvent) -> some View {
        Text(event.name).ni(.title).accessibilityAddTraits(.isHeader).foregroundStyle(NI.foreground)
        Text(when(event)).ni(.sub).foregroundStyle(NI.quiet).padding(.top, 4)
        if let place = event.place {
            Button { mapOpen = true } label: { NIRow(title: place, lead: { NIIcon("map-pin", size: 21) }) }.buttonStyle(.niPress).accessibilityHint("Shows it on a map")
        }
        if let call = event.call {
            Button { openURL(call) } label: { NIRow(title: "Join the call", detail: call.host().map(Text.init), lead: { NIIcon("video", size: 21) }) }.buttonStyle(.niPress)
        }
        ForEach(Array(event.guests.prefix(8).enumerated()), id: \.offset) { _, guest in person(guest) }
        if event.guests.count > 8 { Text("And \(event.guests.count - 8) more").ni(.small).foregroundStyle(NI.quiet).padding(.vertical, 12) }
        if let note = event.description.map(Self.words), !note.isEmpty {
            Text(MailBody.linked(note)).ni(.body).tint(NI.selectedInk).textSelection(.enabled).foregroundStyle(NI.foreground)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.vertical, 14).padding(.horizontal, 16)
                .background(NI.muted, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
                .padding(.top, 16)
        }
        if !about.deals.isEmpty {
            NIListHead("For this")
            ForEach(about.deals) { deal in
                Button { AppRouter.shared.open(.deals(.deal(id: deal.id))) } label: {
                    NIRow(title: deal.line, line: deal.id != about.deals.last?.id, lead: { NIIcon("handshake", size: 21).foregroundStyle(NISection.contacts.color) }, trail: { NIChevron() })
                }
                .buttonStyle(.niPress)
            }
        }
    }

    @ViewBuilder
    private func person(_ guest: CalendarEvent.Guest) -> some View {
        let contact = guest.email.flatMap { about.people[$0.lowercased()] }
        let name = contact?.fullName ?? guest.shown
        let detail = contact?.line ?? answer(guest)
        if let contact {
            Button { AppRouter.shared.open(.people(.person(id: contact.id))) } label: {
                NIRow(title: name, detail: detail.map(Text.init), lead: { NIAvatar(name: name, size: 36) }, trail: { NIChevron() })
            }
            .buttonStyle(.niPress)
        } else {
            NIRow(title: name, detail: detail.map(Text.init), lead: { NIAvatar(name: name, size: 36) })
        }
    }

    private func answer(_ guest: CalendarEvent.Guest) -> String? {
        switch guest.responseStatus?.lowercased() {
        case "accepted": "Coming"
        case "declined": "Not coming"
        case "tentative", "tentativelyaccepted": "Maybe coming"
        case "needsaction", "notresponded", "none": "Hasn’t answered yet"
        default: nil
        }
    }

    private func when(_ event: CalendarEvent) -> String {
        guard let span = event.span else { return "" }
        guard event.allDay else {
            let day = CalendarRules.day(span.start)
            return Calendar.current.isDate(span.start, inSameDayAs: span.end) || span.end.timeIntervalSince(span.start) < 86_400 ? "\(day), \(CalendarRules.range(span))"
                : "\(day), \(CalendarRules.clock(span.start)) to \(CalendarRules.day(span.end)), \(CalendarRules.clock(span.end))"
        }
        // An all-day event ends at the start of the day after its last.
        let last = Calendar.current.date(byAdding: .day, value: -1, to: span.end) ?? span.start
        return last > span.start ? "\(CalendarRules.day(span.start)) to \(CalendarRules.day(last)), all day" : "\(CalendarRules.day(span.start)), all day"
    }

    /// Google writes descriptions as HTML.
    private static func words(_ text: String) -> String {
        text.range(of: #"<[a-zA-Z/][^>]*>|&[a-z]+;"#, options: .regularExpression) != nil ? MailRules.plain(text) : text.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    // MARK: - What can be done

    private func pair(_ event: CalendarEvent) -> some View {
        // Side by side, or one over the other where large text needs the width.
        let layout = size.isAccessibilitySize ? AnyLayout(VStackLayout(spacing: 8)) : AnyLayout(HStackLayout(spacing: 8))
        return layout {
            if store.canMove(event) { Button("Change the time") { sheet = .time }.buttonStyle(.niSecond) }
            Button("Record it") { AppRouter.shared.cover = .recording }.buttonStyle(.niPrimary)
        }
        .padding(.horizontal, 14).padding(.top, 8).padding(.bottom, 2)
        .background(NI.background)
    }

    private func ask(_ event: CalendarEvent?) -> NIAsk {
        guard let event else { return NIAsk(placeholder: "Ask about your day") }
        let context = "The person is on the calendar event \(event.id) “\(event.name)”, \(when(event)) (starts \(event.start ?? "")). Someone else is only told or invited after they say yes."
        return NIAsk(placeholder: store.canMove(event) ? "“Move it to \(CalendarRules.clock(event.span?.end ?? day).replacingOccurrences(of: #" [AP]M$"#, with: "", options: .regularExpression))”" : "Ask about this", context: context)
    }

    /// One sheet has to be gone before the next can come.
    private func choose(_ choice: CalendarMoreSheet.Choice, _ event: CalendarEvent) {
        switch choice {
        case .time: next = .time
        case .invite: if let link = event.htmlLink.flatMap(URL.init(string:)) { openURL(link) }
        case .off: Task { try? await Task.sleep(for: .milliseconds(350)); asking = true }
        }
        sheet = nil
    }

    private func follow() {
        if let next { sheet = next }
        next = nil
    }
}

/// Who the guests are here, and the deals open with them.
@MainActor
final class CalendarAbout: ObservableObject {
    struct Person: Decodable {
        struct Company: Decodable { let name: String? }
        let id: String
        let fullName: String?
        let email: String?
        let jobTitle: String?
        let company: Company?
        var line: String? {
            let parts = [jobTitle, company?.name].compactMap { $0.flatMap { $0.isEmpty ? nil : $0 } }
            return parts.isEmpty ? nil : parts.joined(separator: ", ")
        }
    }

    struct Deal: Decodable, Identifiable {
        let id: String
        let name: String?
        let status: String?
        let value: Double?
        let currency: String?
        var line: String {
            let name = name ?? "Deal"
            guard let value, value > 0 else { return name }
            return "\(name), \(value.formatted(.currency(code: currency ?? "USD").precision(.fractionLength(value.rounded() == value ? 0 : 2))))"
        }
    }

    @Published private(set) var people: [String: Person] = [:]
    @Published private(set) var deals: [Deal] = []

    /// Quietly: the event stands without it.
    func load(_ event: CalendarEvent) async {
        struct People: Decodable { let contacts: [Person]? }
        struct Deals: Decodable { let deals: [Deal]? }
        var found: [String: Person] = [:], open: [Deal] = []
        for guest in event.guests.prefix(5) {
            guard let email = guest.email?.lowercased(), !email.isEmpty, let answer: People = try? await AppAPI.call("GET", "/api/account/contacts", query: ["search": email, "limit": "5"]),
                  let person = answer.contacts?.first(where: { $0.email?.lowercased() == email }) else { continue }
            found[email] = person
            if let answer: Deals = try? await AppAPI.call("GET", "/api/account/pipelines/deals", query: ["contact_id": person.id]) {
                open += (answer.deals ?? []).filter { deal in (deal.status ?? "open") == "open" && !open.contains { $0.id == deal.id } }
            }
        }
        people = found
        deals = open
    }
}
