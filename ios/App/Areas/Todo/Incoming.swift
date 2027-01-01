import Foundation
import SwiftUI

/// Something that came in for the person: a message, a mention, or an email that wants an answer.
struct IncomingItem: Decodable, Identifiable, Equatable {
    struct Actor: Decodable, Equatable { let name: String? }
    struct Open: Decodable, Equatable {
        let kind: String
        let channelId: String?, messageId: String?, threadRootId: String?
        let threadIndexId: String?, providerThreadId: String?, accountId: String?
        let type: String?, id: String?
    }
    struct Row: Decodable, Equatable {
        struct Facts: Decodable, Equatable {
            let reason: String?, place: String?, channelKind: String?, authorName: String?
            enum CodingKeys: String, CodingKey { case reason, place, channelKind, authorName }
            /// Every kind of notice has facts of its own: one that isn't words is left out, not the whole notice.
            init(from decoder: Decoder) throws {
                let c = try decoder.container(keyedBy: CodingKeys.self)
                func words(_ key: CodingKeys) -> String? { (try? c.decodeIfPresent(String.self, forKey: key)) ?? nil }
                reason = words(.reason); place = words(.place); channelKind = words(.channelKind); authorName = words(.authorName)
            }
        }
        let targetType: String?, targetId: String?
        let metadata: Facts?
    }
    let key: String
    let source: String
    let category: String
    let at: String
    let title: String
    var body: String?
    let unread: Bool?
    let notificationIds: [String]?
    /// An email's count of messages: one more is news.
    let messages: Int?
    let actor: Actor?
    let open: Open
    let type: String
    let row: Row?

    var id: String { key }
    var isMail: Bool { source == "mail" }
    private var inChannel: Bool { type == "team_chat_message" && row?.metadata?.channelKind != "dm" && row?.metadata?.place != nil }
    private var place: String { (row?.metadata?.place ?? "").replacingOccurrences(of: "#", with: "") }
    var mentions: Bool { category == "mentions" || (type == "team_chat_message" && inChannel && row?.metadata?.reason == "mention") }
    private var who: String { row?.metadata?.authorName ?? actor?.name ?? title }

    enum Lead: Equatable { case person(String), icon(String), mail }
    var lead: Lead {
        if isMail { return .mail }
        if mentions { return .icon("at-sign") }
        if inChannel { return .icon("hash") }
        if type == "team_chat_message" { return .person(who) }
        return .icon("bell")
    }

    var name: String {
        if type == "team_chat_message" { return mentions ? who : inChannel ? place : who }
        return category == "mentions" ? actor?.name ?? title : title
    }

    var line: String? {
        if type == "team_chat_message" {
            if mentions { return "Mentioned you in \(place)" }
            return inChannel ? body.map { "\(LeadWords.first(who)): \($0)" } : body
        }
        guard category == "mentions", let actor = actor?.name else { return body }
        // "Lena Ortiz mentioned you on …" stands under the name already.
        guard title.hasPrefix(actor + " ") else { return title }
        let rest = title.dropFirst(actor.count + 1)
        return rest.prefix(1).uppercased() + rest.dropFirst()
    }

    /// Nil for what the phone has no page for.
    var route: AppRoute? {
        switch open.kind {
        case "team_chat":
            guard let channel = open.channelId else { return nil }
            if let root = open.threadRootId { return .team(.thread(channelId: channel, rootId: root, focus: open.messageId)) }
            return .team(.channel(id: channel, focus: open.messageId))
        case "mail": return open.providerThreadId.map { .mail(.thread(id: $0, account: open.accountId)) }
        case "record":
            guard let id = open.id else { return nil }
            switch open.type {
            case "action": return UUID(uuidString: id).map { .todo(.action(id: $0)) }
            case "capture": return UUID(uuidString: id).map { .captures(.capture(id: $0)) }
            case "document": return .drive(.document(id: id))
            case "spreadsheet": return .drive(.spreadsheet(id: id, title: "Spreadsheet"))
            case "attachment": return .drive(.file(id: id))
            case "contact": return .people(.person(id: id))
            case "company": return .people(.company(id: id))
            case "deal": return .deals(.deal(id: id))
            case "project": return .projects(.project(id: id))
            case "work_item": return .todo(.work(id: id))
            default: return nil
            }
        default: return nil
        }
    }
}

/// What came in, under Needs you on To do. Looking at it is enough: none of it counts in the number on the icon.
@MainActor
final class Incoming: ObservableObject {
    static let shared = Incoming()

    enum Kind: Hashable { case all, messages, mentions, mail }

    @Published private var all: [IncomingItem] = []
    @Published private(set) var loaded = false
    @Published private(set) var problem: String?
    @Published private var done: [String: Done] = Incoming.kept()
    private var space: UUID?

    /// What an item held when the person was done with it. Something new in it brings it back.
    private struct Done: Codable { let ids: [String]; let messages: Int?; let at: Date }

    private init() {}

    func forget(signedOut: Bool) {
        space = nil
        all = []
        loaded = false
        problem = nil
        if signedOut { done = [:]; keep() }
    }

    /// Without what the person is done with, and without what Needs you shows already.
    func items(_ kind: Kind = .all, needs: NeedsYou) -> [IncomingItem] {
        let jobs = Set(needs.items.filter { $0.source == .work }.map { $0.id.lowercased() }), threads = Set(needs.items.compactMap(\.threadID))
        return all.filter { item in
            if isDone(item) { return false }
            if item.isMail { if let thread = item.open.providerThreadId, threads.contains(thread) { return false } }
            else if item.type == "work_needs_you", item.row?.targetType == "work_item", let job = item.row?.targetId, jobs.contains(job.lowercased()) { return false }
            switch kind {
            case .all: return true
            case .messages: return item.category == "messages" && !item.mentions
            case .mentions: return item.mentions
            case .mail: return item.isMail
            }
        }
    }

    private func isDone(_ item: IncomingItem) -> Bool {
        guard let mark = done[item.key] else { return false }
        if item.isMail { return (item.messages ?? 0) <= (mark.messages ?? 0) }
        return Set(item.notificationIds ?? []).isSubset(of: mark.ids)
    }

    func load() async {
        guard let here = AppAPI.workspace else { return }
        if here != space { forget(signedOut: false); space = here }
        struct Answer: Decodable { let items: [IncomingItem] }
        do {
            let answer: Answer = try await AppAPI.call("GET", "/api/account/inbox")
            guard space == here, AppAPI.workspace == here else { return }
            let lines = Dictionary(all.compactMap { item in item.isMail ? item.body.map { (item.key, $0) } : nil }) { a, _ in a }
            all = answer.items.map { item in
                var item = item
                if item.isMail, item.body == nil { item.body = lines[item.key] }
                return item
            }
            problem = nil
            loaded = true
            await subjects(here)
        } catch is CancellationError {
        } catch let error as URLError where error.code == .cancelled {
        } catch let error as EveHTTPError where error.status == 404 {
            loaded = true
        } catch { problem = AppAPI.words(error) }
    }

    /// An email's subject is read live from its mailbox.
    private func subjects(_ here: UUID) async {
        struct Answer: Decodable { struct Header: Decodable { let subject: String?; let snippet: String? }; let headers: [String: Header]? }
        let ids = all.filter { $0.isMail && $0.body == nil }.compactMap(\.open.threadIndexId).prefix(50)
        guard !ids.isEmpty, let answer: Answer = try? await AppAPI.call("POST", "/api/account/email/threads/headers", body: ["ids": Array(ids)]), space == here else { return }
        all = all.map { item in
            guard item.body == nil, let id = item.open.threadIndexId, let header = answer.headers?[id] else { return item }
            var item = item
            item.body = header.subject ?? header.snippet
            return item
        }
    }

    // MARK: - Doing

    /// Done with it: it leaves at once, and comes back when that didn't work or on Undo.
    func finish(_ item: IncomingItem) async {
        let here = AppAPI.workspace
        done[item.key] = Done(ids: item.notificationIds ?? [], messages: item.messages, at: Date())
        keep()
        do {
            if item.isMail {
                guard let thread = item.open.providerThreadId else { return }
                let _: AppAPI.Done = try await AppAPI.call("POST", "/api/account/email/threads/\(AppAPI.segment(thread))/archive")
            } else { try await mark(item, "done") }
            guard AppAPI.workspace == here else { return }
            Toasts.shared.show("Done") { [weak self] in await self?.bringBack(item) }
        } catch {
            guard AppAPI.workspace == here else { return }
            done[item.key] = nil
            keep()
            Toasts.shared.show(AppAPI.words(error))
        }
    }

    private func bringBack(_ item: IncomingItem) async {
        struct Answer: Decodable { let changed: Int? }
        let here = AppAPI.workspace
        do {
            if item.isMail {
                let answer: Answer = try await AppAPI.call("POST", "/api/account/email/threads/triage", body: ["thread_ids": [item.open.providerThreadId ?? ""], "change": ["archive": false]])
                if answer.changed == 0 { throw AIBackendError.serverError("It couldn’t be put back. It’s in your archive.") }
            } else { try await mark(item, "undone") }
            guard AppAPI.workspace == here else { return }
            done[item.key] = nil
            keep()
            if !all.contains(where: { $0.key == item.key }) { all.append(item); all.sort { (AppAPI.date($0.at) ?? .distantPast) > (AppAPI.date($1.at) ?? .distantPast) } }
        } catch { Toasts.shared.show(AppAPI.words(error)) }
    }

    /// Opening it reads it. It stays until the person is done with it.
    func open(_ item: IncomingItem) {
        guard let route = item.route else { return }
        if item.unread == true, !item.isMail { Task { try? await mark(item, "read") } }
        AppRouter.shared.open(route)
    }

    private func mark(_ item: IncomingItem, _ action: String) async throws {
        let ids = item.notificationIds ?? []
        for start in stride(from: 0, to: ids.count, by: 200) {
            let _: AppAPI.Done = try await AppAPI.call("POST", "/api/account/inbox/notifications", body: ["ids": Array(ids[start..<min(start + 200, ids.count)]), "action": action])
        }
    }

    // MARK: - Kept on this phone

    private static let key = "ni.incoming.done"

    private func keep() {
        done = done.filter { $0.value.at.timeIntervalSinceNow > -30 * 86_400 }
        PreviewOr.defaults?.set(try? JSONEncoder().encode(done), forKey: Self.key)
    }

    private static func kept() -> [String: Done] {
        PreviewOr.defaults?.data(forKey: key).flatMap { try? JSONDecoder().decode([String: Done].self, from: $0) } ?? [:]
    }
}

/// One thing that came in. On its own page there is a check at its end, for done with it.
struct IncomingRow: View {
    let item: IncomingItem
    var checks = false

    var body: some View {
        HStack(spacing: 4) {
            Button { Incoming.shared.open(item) } label: {
                NIRow(title: item.name, detail: item.line.map(Text.init), line: false) {
                    Group {
                        switch item.lead {
                        case .person(let name): NIAvatar(name: name, size: 28)
                        case .icon(let icon): NIIcon(icon, size: 21).foregroundStyle(NI.quiet)
                        case .mail: NISectionIcon(.mail, size: 21)
                        }
                    }
                    // A picture is a little wider than an icon; the names still stand in line with the rows above.
                    .frame(width: 24)
                } trail: { Text(MailRules.time(AppAPI.date(item.at))).lineLimit(1) }
            }
            .buttonStyle(.niPress)
            .disabled(item.route == nil)
            if checks {
                NIRoundButton(icon: "check", label: "Done with \(item.name)", floating: false, ink: NI.quiet) { Task { await Incoming.shared.finish(item) } }
                    .padding(.trailing, -10)
            }
        }
        .overlay(alignment: .bottom) { NI.line.frame(height: 1) }
    }
}

/// Everything that came in.
struct IncomingPage: View {
    @ObservedObject private var incoming = Incoming.shared
    @ObservedObject private var needs = NeedsYou.shared
    @State private var kind = Incoming.Kind.all

    var body: some View {
        let items = incoming.items(kind, needs: needs)
        NIPage("Incoming", ask: NIAsk(placeholder: "Ask what came in", context: "The person is looking at what came in: messages, mentions and mail."), refresh: { await incoming.load() }) {
            NISegments(options: [(.all, "All"), (.messages, "Messages"), (.mentions, "Mentions"), (.mail, "Mail")], selection: $kind)
            VStack(spacing: 0) {
                if !incoming.loaded { CRMFirstRead(problem: incoming.problem) { await incoming.load() } }
                else if items.isEmpty { NIEmpty(title: kind == .all ? "Nothing came in" : "Nothing here").padding(.top, 8) }
                LazyVStack(spacing: 0) { ForEach(items) { IncomingRow(item: $0, checks: true) } }
            }
            .padding(.top, 8)
        }
        .task {
            #if DEBUG
            switch PreviewServer.value("-previewPage") { case "PhIncMsg": kind = .messages; case "PhIncAt": kind = .mentions; case "PhIncMail": kind = .mail; default: break }
            #endif
            await incoming.load()
        }
    }
}
