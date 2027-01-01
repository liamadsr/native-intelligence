import SwiftUI

/// Reads what a card says, from the same places its page does. Nil when there is nothing to show any more.
@MainActor
enum CardReader {
    private typealias Fact = CardFace.Fact
    private typealias Press = CardFace.Press

    private static var faces: [String: CardFace?] = [:]
    private static var round = 0
    private static func key(_ record: RecordCard) -> String {
        "\(SupabaseManager.shared.currentUser?.id.uuidString ?? "") \(AppAPI.workspace?.uuidString ?? "") \(record.kind.rawValue) \(record.id)"
    }

    static func kept(_ record: RecordCard) -> CardFace?? { faces[key(record)] }
    static func forget() { faces = [:]; round += 1 }

    static func read(_ record: RecordCard) async throws -> CardFace? {
        let key = key(record), asked = round
        var face: CardFace?
        do { face = try await self.face(record) } catch let error as EveHTTPError where error.status == 404 || (error.status == 403 && !error.isAuthenticationError) {
            // Gone, or not theirs to see any more.
        }
        // Another space or another person by now.
        guard asked == round, key == self.key(record) else { throw CancellationError() }
        faces.updateValue(face, forKey: key)
        return face
    }

    private static func face(_ record: RecordCard) async throws -> CardFace? {
        var face = CardFace(head: record.kind.word, headIcon: record.kind.mark)
        face.title = record.title
        face.route = record.kind.route(record.id, title: record.title, start: record.start, parent: record.parent)
        switch record.kind {
        case .person: return try await person(record.id, face)
        case .company: return try await company(record.id, face)
        case .deal: return try await deal(record.id, face)
        case .meeting: return try await meeting(record, face)
        case .recording: return try await recording(record.id, face)
        case .project: return try await project(record.id, face)
        case .document: return try await document(record.id, face)
        case .spreadsheet: return try await spreadsheet(record.id, face)
        case .file: return try await file(record.id, face)
        case .message: return try await message(record.id, face)
        case .agent: return try await agent(record.id, face)
        case .change: return try await change(record.id, face)
        case .website: return try await website(face)
        case .outreach: return try await outreach(record.id, face)
        case .search: return try await search(record, face)
        // A to-do has a card of its own, and an email is only ever a line.
        case .todo, .email: return face
        }
    }

    private static func open(_ title: String, _ route: AppRoute?) -> Press? {
        route.map { route in Press(title: title) { _ in AppRouter.shared.open(route) } }
    }

    private static func capital(_ text: String) -> String { text.prefix(1).uppercased() + text.dropFirst() }

    /// "Theo has it", when it isn't the person's own.
    private static func has(_ title: String, _ who: String?) -> String {
        guard let who, !who.isEmpty, who != "You", who != SupabaseManager.shared.personName else { return title }
        return "\(title). \(LeadWords.first(who)) has it."
    }

    private static func at(_ date: Date) -> String { "\(TodoRules.when(date)) at \(CalendarRules.clock(date))" }

    // MARK: - People

    private static func person(_ id: String, _ start: CardFace) async throws -> CardFace? {
        async let asLead: LeadAnswer? = try? AppAPI.call("GET", "/api/account/leads/\(AppAPI.segment(id))")
        let answer: CRMPersonAnswer = try await AppAPI.call("GET", "/api/account/contacts/\(AppAPI.segment(id))")
        let person = answer.contact
        var face = start
        face.title = person.name
        face.tile = .avatar(person.name)
        if let lead = await asLead?.lead, lead.group == "yours" { return self.lead(id, person, lead, face) }
        face.detail = person.line
        if let last = AppAPI.date(person.lastInteractionAt) { face.facts.append(Fact(name: "Last", value: capital(at(last)))) }
        let next = (person.actions ?? []).filter { !["completed", "canceled"].contains($0.statusCategory ?? "") && $0.title?.isEmpty == false }
            .min { (AppAPI.date($0.dueAt) ?? .distantFuture) < (AppAPI.date($1.dueAt) ?? .distantFuture) }
        if let next, let title = next.title { face.facts.append(Fact(name: "Next", value: [title, AppAPI.date(next.dueAt).map { TodoRules.day($0) }].compactMap { $0 }.joined(separator: ", "))) }
        if let note = CapturesRules.outcome(person.notes) { face.facts.append(Fact(name: "Remember", value: note)) }
        if PeopleWords.dial(person.phone) != nil {
            face.presses.append(Press(icon: "phone", title: "Call") { _ in CRMReach.call(person.phone) })
            face.presses.append(Press(icon: "message-circle", title: "Text") { hands in
                if CRMReach.canText(person.phone), let number = PeopleWords.dial(person.phone) { hands.show(.text(CRMTextMessage(number: number))) }
            })
        }
        if let email = person.email, !email.isEmpty { face.presses.append(Press(icon: "mail", title: "Email") { _ in AppRouter.shared.open(.mail(.compose(to: email, name: person.name))) }) }
        return face
    }

    /// A contact who got in touch and waits for an answer.
    private static func lead(_ id: String, _ person: CRMPerson, _ lead: LeadDetail, _ start: CardFace) -> CardFace {
        var face = start
        face.head = "Lead"
        face.headIcon = AnyView(NIIcon("phone-incoming", size: 18).foregroundStyle(NISection.contacts.color))
        face.push = "Your turn"
        face.mark = .needs
        face.detail = lead.request
        face.route = .leads(.lead(id: id))
        if let last = AppAPI.date(lead.lastContactAt) { face.facts.append(Fact(name: "Came in", value: "\(LeadWords.source(lead.lastSource ?? lead.source)), \(at(last))")) }
        if let waited = CardWords.waited(since: AppAPI.date(lead.waitingSince)) { face.facts.append(Fact(name: "Waiting", value: waited)) }
        let phone = lead.phone ?? person.phone
        if PeopleWords.dial(phone) != nil { face.presses.append(Press(icon: "phone", title: "Call") { _ in CRMReach.call(phone) }) }
        // Sending is on its page, under the words.
        if let press = open(lead.reply == nil ? "Open the lead" : "See the answer", face.route) { face.presses.append(press) }
        return face
    }

    private static func company(_ id: String, _ start: CardFace) async throws -> CardFace? {
        async let linked = try? LinkedDeal.on(company: id)
        let answer: CRMCompanyAnswer = try await AppAPI.call("GET", "/api/account/companies/\(AppAPI.segment(id))")
        let company = answer.company, people = company.contacts ?? []
        var face = start
        face.title = company.name ?? start.title
        face.tile = .avatar(face.title)
        face.detail = CapturesRules.outcome(company.description) ?? company.industry
        if let who = CardWords.names(people.map(\.name)) { face.facts.append(Fact(name: "Who", value: who)) }
        let deal = (await linked ?? []).first { $0.status != "won" && $0.status != "lost" }
        if let deal {
            face.facts.append(Fact(name: "Open", value: [deal.title, deal.stage?.lowercased()].compactMap { $0 }.joined(separator: ", ")))
            if let press = open("See the deal", .deals(.deal(id: deal.id))) { face.presses.append(press) }
        }
        if let one = people.first(where: { $0.email?.isEmpty == false }), let email = one.email, let press = open("Write to \(LeadWords.first(one.name))", .mail(.compose(to: email, name: one.name))) { face.presses.append(press) }
        return face
    }

    private static func deal(_ id: String, _ start: CardFace) async throws -> CardFace? {
        async let todos = try? DealsAPI.todos(id)
        async let papers = try? DealsAPI.papers(id)
        let board = try await DealsAPI.board(of: id)
        guard let deal = board.deals.first(where: { $0.id.lowercased() == id.lowercased() }) else { return nil }
        var face = start
        face.title = deal.title
        face.tile = .icon(RecordKind.deal.picture(22))
        face.detail = board.who(deal)
        face.push = deal.value?.words
        face.pushStrong = true
        face.steps = CardWords.steps(board.pipeline.stages.filter { $0.kind != "lost" }.map(\.name), at: deal.stage)
        if face.steps.isEmpty, !deal.stage.isEmpty { face.facts.append(Fact(name: "Stage", value: deal.stage)) }
        if let next = (await todos ?? []).first, let title = next.title {
            face.facts.append(Fact(name: "Next", value: has(title, next.assignee?.displayName)))
        }
        if DealSums.kind(of: deal, in: board.pipeline.stages) == "open", let close = AppAPI.date(deal.expectedClose) { face.facts.append(Fact(name: "Decides", value: "By \(DealsAPI.day(close))")) }
        if let press = open("Open the deal", face.route) { face.presses.append(press) }
        if let quote = (await papers ?? []).first(where: { $0.label?.localizedCaseInsensitiveContains("quote") == true }),
           let press = open("See the quote", quote.type == "spreadsheet" ? .drive(.spreadsheet(id: quote.id, title: quote.label ?? "Quote")) : .drive(.document(id: quote.id))) { face.presses.append(press) }
        return face
    }

    // MARK: - The day

    private static func meeting(_ record: RecordCard, _ start: CardFace) async throws -> CardFace? {
        guard let when = CalendarRules.date(record.start) else { return start }
        let store = CalendarStore.shared
        await store.load(when)
        // Moved to this month since.
        if store.event(record.id, near: when) == nil { await store.load(.now) }
        guard let event = store.event(record.id, near: when), let span = event.span else {
            if let problem = store.problem { throw EveHTTPError(status: 0, code: nil, message: problem) }
            // Called off or moved since, or on a calendar this phone doesn't read: its name stands, and no page opens.
            var face = start
            face.route = nil
            return face
        }
        var face = start
        let clock = CardWords.tile(CalendarRules.clock(span.start))
        let today = Calendar.current.isDateInToday(span.start)
        face.title = event.name
        face.tile = event.allDay ? .icon(RecordKind.meeting.picture(22)) : .day(clock.big, clock.small)
        face.push = CalendarRules.day(span.start)
        face.detail = [event.allDay ? "All day" : CalendarRules.range(span), event.place].compactMap { $0 }.joined(separator: ", ")
        face.route = .calendar(.event(id: event.id, on: Calendar.current.startOfDay(for: span.start)))
        if let with = CardWords.names(event.guests.map(\.shown)) { face.facts.append(Fact(name: "With", value: with)) }
        if let about = CapturesRules.outcome(event.description.map(CalendarEventPage.words)) { face.facts.append(Fact(name: "About", value: about)) }
        guard span.end > .now else { return face }
        if store.canMove(event) { face.presses.append(Press(title: "Move it") { $0.show(.move(event)) }) }
        if today { face.presses.append(Press(icon: "audio-lines", title: "Record it") { _ in AppRouter.shared.cover = .recording }) }
        return face
    }

    private static func recording(_ id: String, _ start: CardFace) async throws -> CardFace? {
        guard let uuid = UUID(uuidString: id) else { return nil }
        let path = "/api/account/captures/\(uuid.uuidString.lowercased())"
        async let came: CapturePage.CameAnswer? = try? AppAPI.call("GET", path + "/actions")
        async let decided: CapturePage.DecidedAnswer? = try? AppAPI.call("GET", path + "/decisions")
        guard let capture = try await CaptureStore.shared.look(uuid) else { return nil }
        var face = start
        face.title = capture.title
        face.tile = .icon(RecordKind.recording.picture(22))
        face.push = CapturesRules.length(capture.durationSeconds)
        face.detail = capital(at(CaptureStore.day(capture)))
        face.words = CapturesRules.outcome(capture.summaryWords)
        let things = (await came?.actions ?? []).filter { !["dismissed", "suggested"].contains($0.confirmation ?? "") }
        if let words = CardWords.cameOfIt(things.count, done: things.filter(\.done).count) { face.facts.append(Fact(name: "Came of it", value: words)) }
        let agreed = (await decided?.decisions ?? []).filter { $0.confirmation != "dismissed" }.compactMap(\.content).filter { !$0.isEmpty }.prefix(2)
        if !agreed.isEmpty { face.facts.append(Fact(name: "Decided", value: agreed.map { $0.hasSuffix(".") ? $0 : $0 + "." }.joined(separator: " "))) }
        if capture.transcript?.isEmpty == false, let press = open("Word for word", .captures(.words(id: uuid))) { face.presses.append(press) }
        if let press = open("Open the notes", .captures(.capture(id: uuid))) { face.presses.append(press) }
        return face
    }

    private static func project(_ id: String, _ start: CardFace) async throws -> CardFace? {
        async let inside = try? ProjectStore.shared.inside(id)
        let project = try await ProjectStore.shared.one(id)
        var face = start
        face.title = project.name
        face.tile = .icon(RecordKind.project.picture(22))
        face.detail = CapturesRules.outcome(project.description)
        guard let inside = await inside else { return face }
        face.facts.append(Fact(name: "To do", value: inside.todos.isEmpty ? "Nothing open" : "\(inside.todos.count) open"))
        if let next = inside.todos.min(by: { (AppAPI.date($0.dueAt) ?? .distantFuture) < (AppAPI.date($1.dueAt) ?? .distantFuture) }), let title = next.title {
            face.facts.append(Fact(name: "Next", value: has(title, next.assigneeName)))
        }
        if let has = CardWords.inside(notes: inside.captures.count, files: inside.files.count) { face.facts.append(Fact(name: "In it", value: has)) }
        return face
    }

    // MARK: - Papers

    private static func document(_ id: String, _ start: CardFace) async throws -> CardFace? {
        struct Answer: Decodable { let document: DriveDocument }
        let answer: Answer = try await AppAPI.call("GET", "/api/account/documents/\(AppAPI.segment(id))")
        let document = answer.document, content = document.content ?? ""
        var face = start
        face.title = document.title.flatMap { $0.isEmpty ? nil : $0 } ?? "Untitled"
        face.tile = .icon(RecordKind.document.picture(22))
        let who = document.createdByName.map { $0 == SupabaseManager.shared.personName ? "You" : LeadWords.first($0) }
        face.detail = DriveWords.touched(by: who, made: AppAPI.date(document.createdAt), changed: AppAPI.date(document.updatedAt))
        face.page = CardWords.opening(content)
        if !content.isEmpty {
            let title = face.title
            face.presses.append(Press(icon: "share", title: "Share") { $0.show(.share(CRMShared(items: ["\(title)\n\n\(content)"]))) })
        }
        if let press = open("Read it", face.route) { face.presses.append(press) }
        return face
    }

    private static func spreadsheet(_ id: String, _ start: CardFace) async throws -> CardFace? {
        struct Sheets: Decodable { let spreadsheets: [DriveSheet] }
        async let sheets: Sheets? = try? AppAPI.call("GET", "/api/account/spreadsheets")
        let data = try await AppAPI.data("GET", "/api/account/spreadsheets/\(AppAPI.segment(id))/export", query: ["format": "csv", "sheet": "0"])
        let sheet = await sheets?.spreadsheets.first { $0.id.lowercased() == id.lowercased() }
        var face = start
        face.title = sheet?.title ?? start.title
        face.tile = .icon(RecordKind.spreadsheet.picture(22))
        if let sheet { face.detail = DriveWords.touched(by: nil, made: AppAPI.date(sheet.createdAt), changed: AppAPI.date(sheet.updatedAt)) }
        face.route = .drive(.spreadsheet(id: id, title: face.title))
        // Three columns are what a card has room for.
        let rows = DriveCSV.table(String(decoding: data, as: UTF8.self)).prefix(4).map { Array($0.prefix(3)) }
        if rows.contains(where: { $0.contains { !$0.isEmpty } }) { face.table = Array(rows) }
        return face
    }

    private static func file(_ id: String, _ start: CardFace) async throws -> CardFace? {
        let file = try await DriveStore.one(id)
        var face = start
        face.title = file.name
        face.tile = .icon(AnyView(DriveIcon(kind: file.kind, size: 22)))
        face.detail = file.from
        face.push = [file.kind == .pdf ? "PDF" : (file.name as NSString).pathExtension.uppercased(), DriveWords.size(file.fileSizeBytes) ?? ""].filter { !$0.isEmpty }.joined(separator: ", ")
        // Its pages are only known from the file itself: a big one isn't fetched for that.
        if file.kind == .pdf, let path = file.storagePath, (file.fileSizeBytes ?? .max) < 5_000_000,
           let url = try? await DriveStore.file(path, named: file.name), let paper = await DriveStore.paper(url) {
            face.push = "PDF, \(paper.pages) \(paper.pages == 1 ? "page" : "pages")"
        }
        face.presses = [Press(title: "What does it say?") { _ in
            if AgentCall.shared.isOn { AgentCall.shared.pressed("What does \(file.name) say?") }
            else { Task { do { try await ChatSessionStore.shared.general.say("What does \(file.name) say?", about: "The person is looking at the file “\(file.name)” (attachment \(id)).") } catch { Toasts.shared.show(AppAPI.words(error)) } } }
        }]
        if let press = open("Open it", face.route) { face.presses.append(press) }
        return face
    }

    // MARK: - The team and the agents

    private static func message(_ id: String, _ start: CardFace) async throws -> CardFace? {
        let store = TeamChatStore.shared
        if store.channels.isEmpty || store.members.isEmpty { await store.refresh() }
        let message = try await TeamChatAPI.shared.message(id: id).message
        guard !message.isDeleted else { return nil }
        let channel = store.channel(message.channelId)
        var face = start
        face.title = TeamChatNames.author(of: message, members: store.members, me: store.me)
        face.tile = .avatar(face.title)
        face.detail = channel.map { $0.kind == .dm ? "Direct message" : store.title(of: $0) }
        face.push = TeamChatFormat.foundTime(message.createdAt)
        let words = ChatReplyText.strippingComments(message.body, streaming: false).trimmingCharacters(in: .whitespacesAndNewlines)
        face.words = words.isEmpty ? nil : words
        let route: AppRoute = message.threadRootId.map { .team(.thread(channelId: message.channelId, rootId: $0, focus: message.id)) } ?? .team(.channel(id: message.channelId, focus: message.id))
        face.route = route
        if let press = open("Open", route) { face.presses = [press] }
        return face
    }

    private static func agent(_ id: String, _ start: CardFace) async throws -> CardFace? {
        let one = try await AgentsAPI.one(id)
        guard let seat = one.teammate else { return nil }
        let job = one.items.first(where: \.isWorking)
        var face = start
        face.title = seat.isOwn ? OwnAgent.shared.name : seat.name
        face.tile = .orb(job == nil ? .resting : .working)
        face.detail = job?.title ?? seat.about
        face.push = job == nil ? nil : "Working"
        face.route = seat.isOwn ? .agents(.mine) : .agents(.agent(id: id))
        if let progress = job?.progress, let done = progress.done, let total = progress.total, total > 0 {
            face.bar = done / total
            face.note = "\(Int(done)) of \(Int(total)) done"
        } else if let step = job?.currentStep, !step.isEmpty { face.note = step }
        return face
    }

    // MARK: - Growing

    /// The changes on their way live: a second press does nothing.
    private static var sending: Set<String> = []

    /// The change the agent was asked for, and no other: a later one has its own card.
    private static func change(_ id: String, _ start: CardFace) async throws -> CardFace? {
        let kept = try await GrowAPI.site()
        var face = start
        face.tile = .icon(RecordKind.change.picture(22))
        if let done = kept.changed?.first(where: { $0.id == id }) {
            face.title = CapturesRules.outcome(done.title) ?? "A change to your website"
            face.push = "Live"
            face.mark = .good
            face.route = .grow(.website)
            return face
        }
        guard let change = kept.change, change.id == id else { return nil }
        face.title = change.next ?? "A change to your website"
        face.route = change.waits ? .grow(.siteChange) : .grow(.website)
        guard change.waits else {
            face.push = change.state == "preparing" ? "Being made" : "Going live"
            return face
        }
        face.push = "Ready"
        face.mark = .good
        face.note = change.warn
        if let press = open("See the change", face.route) { face.presses.append(press) }
        if let card = change.card, kept.canChange != false {
            face.presses.append(Press(title: "Put it live") { hands in
                guard sending.insert(id).inserted else { return }
                Task {
                    defer { sending.remove(id) }
                    do {
                        try await NeedsYou.shared.answer(card, .accept)
                        Toasts.shared.show("On its way. It is live in a few minutes.")
                    } catch { Toasts.shared.show(AppAPI.words(error)) }
                    hands.again()
                }
            })
        }
        return face
    }

    private static func website(_ start: CardFace) async throws -> CardFace? {
        async let visits = GrowAPI.visits()
        let kept = try await GrowAPI.site(), seen = await visits
        var face = start
        face.title = ""
        face.push = Date.now.formatted(.dateTime.month(.wide))
        if let count = seen?.visits { face.numbers.append((count.formatted(), count == 1 ? "visit" : "visits")) }
        face.numbers.append((kept.sent.formatted(), kept.sent == 1 ? "form sent" : "forms sent"))
        if let press = open("Open Website", face.route) { face.presses.append(press) }
        // The page people see most, after the front one.
        if let page = seen?.pages.first(where: { $0.path != "/" }), let home = (kept.site?.url).flatMap(URL.init(string:)), let url = URL(string: page.path, relativeTo: home)?.absoluteURL {
            face.note = "“\(GrowRules.pageName(page.path))” is the page people look at most, after the front one."
            if let press = open("See that page", .grow(.sitePage(url: url.absoluteString, title: GrowRules.pageName(page.path)))) { face.presses.append(press) }
        }
        return face
    }

    private static func outreach(_ id: String, _ start: CardFace) async throws -> CardFace? {
        let round = try await GrowAPI.round(id)
        var face = start
        face.title = round.sequence.name
        face.tile = .icon(RecordKind.outreach.picture(22))
        face.detail = round.people.isEmpty ? "Nobody on it yet" : round.progress
        face.push = switch round.sequence.status {
        case "active": "Going out"
        case "paused": "Paused"
        case "draft": "Not started"
        default: nil
        }
        if !round.people.isEmpty {
            face.bar = Double(round.people.filter(\.written).count) / Double(round.people.count)
            face.barInk = NISection.outreach.color
            face.facts = [Fact(name: "Answered", value: round.answered.formatted())]
        }
        if let press = open("Open it", face.route) { face.presses = [press] }
        return face
    }

    private static func search(_ record: RecordCard, _ start: CardFace) async throws -> CardFace? {
        guard let tracker = record.parent, let word = try await GrowAPI.word(record.id, in: tracker) else { return nil }
        var face = start
        face.title = word.keyword
        face.detail = word.line
        if let position = word.spot?.position {
            let place = CardWords.tile(place: GrowRules.place(position))
            face.tile = .day(place.big, place.small)
        } else { face.tile = .icon(RecordKind.search.picture(22)) }
        face.presses = [open("What people type", .grow(.seo)), open("Open it", face.route)].compactMap { $0 }
        return face
    }
}
