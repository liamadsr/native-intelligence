import Foundation

/// An email as a list shows it, from the lanes or, where the new Mail is off, from the plain inbox.
struct MailItem: Identifiable, Equatable {
    /// The index row's id.
    let id: String
    /// The mailbox's own id for the thread: what every route takes.
    let thread: String
    let account: String?
    let from: String
    let address: String?
    /// What it wants, or its subject.
    var line: String
    let at: Date?
    var isNew: Bool
    let lane: String
    let home: String?
    let group: String?
    /// The morning tidy archived it: the batch to undo.
    let tidied: String?
    let junk: Bool
    /// A reply to it is written and waits.
    let written: Bool
    /// When it comes back.
    let back: Date?
    let backNow: Bool
}

/// The person's mail in the open space.
@MainActor
final class MailStore: ObservableObject {
    static let shared = MailStore()

    @Published private(set) var items: [MailItem] = []
    /// Whether the mail is sorted here. Nil until it has been read.
    @Published private(set) var sorted: Bool?
    /// There is older mail than what was read.
    @Published private(set) var more = false
    @Published private(set) var tidiedAt: Date?
    @Published private(set) var problem: String?
    @Published private(set) var loading = false
    /// Emails dealt with on this phone, hidden until the server's list has caught up.
    @Published private var gone: [String: Date] = [:]
    private var space: UUID?
    private var again = false

    private init() {}

    func shown(in segment: MailRules.Segment) -> [MailItem] {
        items.filter { gone[$0.thread] == nil && MailRules.shows(lane: $0.lane, home: $0.home, tidied: $0.tidied != nil, junk: $0.junk, in: segment) }
    }

    /// The plain inbox, where nothing is sorted.
    var inbox: [MailItem] { items.filter { gone[$0.thread] == nil } }
    var later: [MailItem] { items.filter { $0.lane == "snoozed" && gone[$0.thread] == nil }.sorted { ($0.back ?? .distantFuture) < ($1.back ?? .distantFuture) } }
    var tidy: (batch: String, items: [MailItem])? {
        let put = items.filter { $0.tidied != nil }
        return put.first.flatMap { first in first.tidied.map { batch in (batch, put.filter { $0.tidied == batch }) } }
    }

    // MARK: - Reading

    func load() async {
        if AppAPI.workspace != space {
            space = AppAPI.workspace
            items = []
            sorted = nil
            gone = [:]
        }
        // One read at a time; a second one asked for meanwhile runs after it.
        guard !loading else { again = true; return }
        loading = true
        repeat {
            again = false
            await read()
        } while again
        loading = false
    }

    private func read() async {
        let started = Date()
        let from = space
        do {
            do {
                let answer: Lanes = try await AppAPI.call("GET", "/api/account/email/lanes", query: ["readable": "1"])
                guard from == AppAPI.workspace else { return }
                let old = Dictionary(items.map { ($0.id, $0.line) }, uniquingKeysWith: { a, _ in a })
                sorted = true
                more = answer.more ?? false
                tidiedAt = AppAPI.date(answer.tidiedAt)
                items = (answer.threads ?? []).map { $0.item(line: $0.ask ?? $0.heldSubject ?? old[$0.id] ?? "") }
                caughtUp(since: started)
                await fillLines()
            } catch let error as EveHTTPError where error.status == 404 {
                let answer: Inbox = try await AppAPI.call("GET", "/api/account/email/threads", query: ["folder": "inbox", "readable": "1", "who": "1", "per_page": "50"])
                guard from == AppAPI.workspace else { return }
                sorted = false
                more = answer.hasMore ?? false
                tidiedAt = nil
                items = (answer.threads ?? []).map { $0.item(line: $0.subject ?? "") }
                caughtUp(since: started)
                await fillLines()
            }
            problem = nil
        } catch is CancellationError {
        } catch let error as URLError where error.code == .cancelled {
        } catch { problem = AppAPI.words(error) }
    }

    /// The lists come without subjects, which are read live from the mailbox, fifty at a time.
    private func fillLines(tidied: Bool = false) async {
        let missing = items.filter { ($0.line.isEmpty || $0.from.contains("@")) && ($0.tidied != nil) == tidied && !$0.junk }.prefix(150).map(\.id)
        for start in stride(from: 0, to: missing.count, by: 50) {
            let ids = Array(missing[start..<min(start + 50, missing.count)])
            guard let answer: Headers = try? await AppAPI.call("POST", "/api/account/email/threads/headers", body: ["ids": ids]), let headers = answer.headers else { return }
            items = items.map { item in
                guard let header = headers[item.id] else { return item }
                return item.with(line: item.line.isEmpty ? header.subject ?? header.snippet ?? "" : item.line, from: item.from.contains("@") ? header.fromName : nil)
            }
        }
    }

    /// The same for what the tidy archived, which is only read when someone looks.
    func fillTidy() async { await fillLines(tidied: true) }

    /// Keeps what was done after the read began hidden; the rest is as the server says.
    private func caughtUp(since: Date) { gone = gone.filter { $0.value > since } }

    /// The mailbox's id for a thread that may have been named by its index row (search and the agent's lists do).
    func thread(_ id: String) async throws -> String {
        guard UUID(uuidString: id) != nil else { return id }
        if let item = items.first(where: { $0.id == id }) { return item.thread }
        struct Found: Decodable { let providerThreadId: String }
        do {
            let found: Found = try await AppAPI.call("GET", "/api/account/email/threads/lookup", query: ["id": id])
            return found.providerThreadId
        } catch let error as EveHTTPError where error.status == 404 { return id }
    }

    // MARK: - Doing

    private func path(_ thread: String, _ what: String) -> String { "/api/account/email/threads/\(AppAPI.segment(thread))/\(what)" }

    /// Hides it at once, does it, and puts it back where it was when that fails.
    private func away(_ thread: String, said: String, _ act: () async throws -> (@MainActor () async throws -> Void)?) async -> Bool {
        gone[thread] = Date()
        do {
            let back = try await act()
            gone[thread] = Date()
            Toasts.shared.show(said, undo: back.map { back in
                { [weak self] in
                    do {
                        try await back()
                        self?.gone[thread] = nil
                        await self?.load()
                    } catch { Toasts.shared.show(AppAPI.words(error)) }
                }
            })
            Task { await load() }
            return true
        } catch {
            gone[thread] = nil
            Toasts.shared.show(AppAPI.words(error))
            return false
        }
    }

    func archive(_ thread: String) async -> Bool {
        await away(thread, said: "Archived") {
            let _: AppAPI.Done = try await AppAPI.call("POST", path(thread, "archive"))
            return {
                struct Answer: Decodable { let changed: Int? }
                let answer: Answer = try await AppAPI.call("POST", "/api/account/email/threads/triage", body: ["thread_ids": [thread], "change": ["archive": false]])
                if answer.changed == 0 { throw AIBackendError.serverError("It couldn’t be put back. It’s in your archive.") }
            }
        }
    }

    func trash(_ thread: String) async -> Bool {
        let canUndo = sorted == true
        return await away(thread, said: "In the trash") {
            let _: AppAPI.Done = try await AppAPI.call("POST", path(thread, "trash"))
            guard canUndo else { return nil }
            return { let _: AppAPI.Done = try await AppAPI.call("DELETE", "/api/account/email/threads/\(AppAPI.segment(thread))/trash") }
        }
    }

    func later(_ thread: String, account: String?, _ choice: MailRules.Later) async -> Bool {
        await away(thread, said: "It comes back \(choice.back)") {
            var body: [String: Any] = ["kind": "snooze", "until": choice.at.formatted(.iso8601)]
            if let account { body["account"] = account }
            let data = try await AppAPI.data("POST", path(thread, "return"), body: body)
            // What it was before goes back as it came, nothing included.
            let before = (try? JSONSerialization.jsonObject(with: data) as? [String: Any])?["before"] ?? NSNull()
            return {
                var body: [String: Any] = ["undo": before]
                if let account { body["account"] = account }
                let _: AppAPI.Done = try await AppAPI.call("POST", "/api/account/email/threads/\(AppAPI.segment(thread))/return", body: body)
            }
        }
    }

    func mark(_ item: MailItem, read: Bool) async {
        set(item.thread, isNew: !read)
        do { let _: AppAPI.Done = try await AppAPI.call("POST", path(item.thread, "mark-read"), body: ["is_read": read]) }
        catch {
            set(item.thread, isNew: read)
            Toasts.shared.show(AppAPI.words(error))
        }
    }

    /// Opening an email reads it, on the server too.
    func opened(_ thread: String) { set(thread, isNew: false) }

    private func set(_ thread: String, isNew: Bool) {
        items = items.map { item in
            guard item.thread == thread else { return item }
            var item = item
            item.isNew = isNew
            return item
        }
    }

    /// Everything the morning tidy archived, back in the inbox.
    func undoTidy(_ batch: String) async {
        struct Answer: Decodable { let restored: Int?; let failed: Int? }
        do {
            let answer: Answer = try await AppAPI.call("POST", "/api/account/email/auto-archive/\(AppAPI.segment(batch))/undo")
            let count = answer.restored ?? 0
            Toasts.shared.show((answer.failed ?? 0) > 0 ? "\(count) are back. \(answer.failed ?? 0) couldn’t be moved." : count == 1 ? "1 email is back in your inbox" : "\(count) emails are back in your inbox")
            await load()
        } catch { Toasts.shared.show(AppAPI.words(error)) }
    }
}

// MARK: - The server's answers

private struct Lanes: Decodable {
    let threads: [Row]?
    let tidiedAt: String?
    let more: Bool?
}

private struct Inbox: Decodable {
    let threads: [Row]?
    let hasMore: Bool?
}

private struct Headers: Decodable {
    struct Header: Decodable { let subject: String?; let snippet: String?; let fromName: String? }
    let headers: [String: Header]?
}

private struct Row: Decodable {
    struct To: Decodable { let name: String?; let email: String? }
    struct Back: Decodable { let until: String?; let now: Bool? }
    let id: String
    let providerThreadId: String
    let accountId: String?
    let subject: String?
    let fromEmail: String?
    let fromName: String?
    let isUnread: Bool?
    let lastMessageAt: String?
    let folder: String?
    let lane: String?
    let home: String?
    let group: String?
    let ask: String?
    let held: Bool?
    let heldSubject: String?
    let tidied: String?
    let to: To?
    let back: Back?

    func item(line: String) -> MailItem {
        let person = to.flatMap { $0.name ?? $0.email }.map { "To \($0)" }
        return MailItem(id: id, thread: providerThreadId, account: accountId, from: person ?? fromName ?? fromEmail ?? "Unknown sender", address: to?.email ?? fromEmail, line: line,
                        at: AppAPI.date(lastMessageAt), isNew: isUnread ?? false, lane: lane ?? "other", home: home, group: group, tidied: tidied,
                        junk: folder == "spam" || group == "junk", written: held ?? false, back: AppAPI.date(back?.until), backNow: back?.now ?? false)
    }
}

private extension MailItem {
    func with(line: String, from name: String?) -> MailItem {
        let shown = name.flatMap { $0.isEmpty ? nil : $0 }.map { from.hasPrefix("To ") ? from : $0 } ?? from
        return MailItem(id: id, thread: thread, account: account, from: shown, address: address, line: line, at: at, isNew: isNew, lane: lane, home: home, group: group,
                        tidied: tidied, junk: junk, written: written, back: back, backNow: backNow)
    }
}
