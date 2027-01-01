//
//  TeamChatSearches.swift
//  Native Intelligence
//
//  Team chat's search: the words go to the app's own search route (messages,
//  the words inside files, channels), people and file names are found on the
//  phone. Also the files of one conversation, and the last searches, kept on
//  this phone for one person in one workspace until they sign out.
//

import Foundation
import Supabase

@MainActor
final class TeamChatSearchModel: ObservableObject {
    enum Tab: String, CaseIterable { case all = "All", messages = "Messages", people = "People", channels = "Channels", files = "Files" }
    enum Phase: Equatable { case idle, looking, done, failed(String) }

    @Published var query = ""
    @Published var tab = Tab.all
    @Published var narrow: TeamChatNarrow
    @Published private(set) var phase = Phase.idle
    /// Messages and files, before they are narrowed.
    @Published private(set) var found: [TeamChatFound] = []
    /// The server handed back as many as it ever does: there may be others.
    @Published private(set) var full = false
    @Published private(set) var recent: [String] = TeamChatSearches.recent()

    let store: TeamChatStore
    /// Channels the server knows and the list doesn't (made a moment ago).
    private var otherChannels: [TeamChatChannel] = []
    /// What `found` and `otherChannels` answer.
    private var answered = ""
    /// Who wrote it and the files by name are in too.
    private var complete = false
    private var sent: [TeamChatFound]?

    init(narrow: TeamChatNarrow = TeamChatNarrow(), store: TeamChatStore? = nil) {
        self.narrow = narrow
        self.store = store ?? .shared
    }

    private var names: [String: String] { store.members.mapValues(\.name) }
    private var kept: [TeamChatFound] { found.filter { narrow.keeps($0, names: names) } }

    /// Who, where and when are about what was said: people and channels have none of the three.
    var canNarrow: Bool { tab != .people && tab != .channels }
    var narrowed: Bool { narrow.isOn && canNarrow }

    var people: [TeamChatMember] {
        narrowed ? [] : store.memberList.filter { $0.displayName != nil && TeamChatSearch.matches([$0.name], query) }
    }
    var channels: [TeamChatChannel] {
        narrowed ? [] : store.channels.filter { $0.kind == .channel && TeamChatSearch.matches([$0.name, $0.topic], query) } + otherChannels
    }
    var messages: [TeamChatFound] { kept.filter { !$0.inFile && $0.file == nil } }
    var files: [TeamChatFound] { kept.filter { $0.inFile || $0.file != nil } }

    func shows(_ one: Tab) -> Bool { tab == .all || tab == one }

    var nothing: Bool {
        phase == .done && answered == query && (!shows(.people) || people.isEmpty) && (!shows(.channels) || channels.isEmpty)
            && (!shows(.messages) || messages.isEmpty) && (!shows(.files) || files.isEmpty)
    }

    // MARK: - Looking

    /// Called with every change of the words, and cancelled by the next: an older answer never lands on newer words.
    func look(wait: Bool = true) async {
        let asked = query
        guard TeamChatSearch.ready(asked) else {
            (found, otherChannels, full, phase, answered) = ([], [], false, .idle, "")
            return
        }
        if answered == asked, phase == .done, complete { return }
        if wait { try? await Task.sleep(for: .milliseconds(250)) }
        guard !Task.isCancelled else { return }
        phase = .looking
        do {
            let answer = try await ask(asked)
            guard !Task.isCancelled, asked == query else { return }
            let hits = answer.messages.map(\.found)
            let known = Set(store.channels.map(\.id))
            otherChannels = answer.channels.filter { !known.contains($0.id) }.map(\.channel)
            full = hits.count >= TeamChatSearch.most
            let named = (sent ?? []).filter { TeamChatSearch.matches([$0.file?.name], asked) }
            found = merged(hits, named)
            (answered, complete) = (asked, false)
            phase = .done
            await fill(hits, asked)
        } catch {
            guard !Task.isCancelled, asked == query else { return }
            (found, otherChannels, full, answered) = ([], [], false, "")
            phase = .failed(AppAPI.words(error))
        }
    }

    /// The route says who wrote a message by name only, and a file's words without the file: the messages
    /// themselves say the rest. Without them the search still stands.
    private func fill(_ hits: [TeamChatFound], _ asked: String) async {
        if sent == nil { sent = try? await TeamChatSearches.files(in: nil, store: store) }
        let rows = await TeamChatSearches.messages(hits.map(\.messageId), store: store)
        guard !Task.isCancelled, asked == query else { return }
        let whole = hits.map { hit -> TeamChatFound in
            guard let m = rows[hit.messageId] else { return hit }
            var hit = hit
            hit.authorMemberId = m.authorMemberId
            hit.isAgent = m.isAgent
            hit.author = TeamChatSearches.author(of: m, store: store)
            if hit.inFile { hit.file = m.attachments.first { hit.text.hasPrefix($0.name) } }
            return hit
        }
        found = merged(whole, (sent ?? []).filter { TeamChatSearch.matches([$0.file?.name], asked) })
        complete = true
    }

    private func merged(_ hits: [TeamChatFound], _ named: [TeamChatFound]) -> [TeamChatFound] {
        let there = Set(hits.map(\.id))
        return hits + named.filter { !there.contains($0.id) }
    }

    /// A search that led somewhere is one to keep.
    func keep() {
        guard phase == .done, answered == query else { return }
        recent = TeamChatSearches.keep(query)
    }

    // MARK: - The route

    private struct Answer: Decodable {
        struct Hit: Decodable {
            let id: String, title: String, place: String, author: String, channelId: String, createdAt: String
            let threadRootId: String?
            /// The route's name for the writer of words found in a file.
            var found: TeamChatFound {
                TeamChatFound(messageId: id.lowercased(), channelId: channelId.lowercased(), threadRootId: threadRootId?.lowercased(), text: title, author: author,
                              createdAt: createdAt, place: place, inFile: author == "A file")
            }
        }
        struct Channel: Decodable {
            let id: String, name: String, status: String?
            var channel: TeamChatChannel {
                TeamChatChannel(id: id.lowercased(), kind: .channel, name: name, topic: status, teamId: nil, dmMemberId: nil, lastMessageAt: nil, archivedAt: nil,
                                unread: 0, mentions: 0, threadUnread: 0, threadMentions: 0, notify: .mentions)
            }
        }
        struct Results: Decodable { let teamChatMessage: [Hit]?; let teamChatChannel: [Channel]? }
        let results: Results
    }

    private func ask(_ words: String) async throws -> (messages: [Answer.Hit], channels: [Answer.Channel]) {
        #if DEBUG
        if PreviewServer.on {
            let answer = try AppAPI.decoder.decode(Answer.self, from: TeamChatFixture.searched(words))
            return (answer.results.teamChatMessage ?? [], [])
        }
        #endif
        let answer: Answer = try await AppAPI.call("GET", "/api/account/search",
                                                   query: ["q": words, "types": "team_chat_message,team_chat_channel", "limit": "\(TeamChatSearch.most)"])
        return (answer.results.teamChatMessage ?? [], answer.results.teamChatChannel ?? [])
    }
}

@MainActor
enum TeamChatSearches {
    /// The most messages with files read at once.
    static let mostFiles = 200

    static func author(of m: TeamChatMessage, store: TeamChatStore) -> String {
        if m.isAgent { return m.agentName ?? store.agentName }
        return TeamChatNames.author(of: m, members: store.members, me: store.me)
    }

    // MARK: Read straight from the tables, which show a person only what they may read.

    /// The files sent in one conversation, or in all of them, newest first.
    static func files(in channelId: String?, store: TeamChatStore) async throws -> [TeamChatFound] {
        let rows: [TeamChatMessage]
        #if DEBUG
        if PreviewServer.on { rows = TeamChatFixture.withFiles.filter { channelId == nil || $0.channelId == channelId } }
        else { rows = try await sent(in: channelId) }
        #else
        rows = try await sent(in: channelId)
        #endif
        return rows.flatMap { m in
            m.attachments.map { file in
                TeamChatFound(messageId: m.id.lowercased(), channelId: m.channelId.lowercased(), threadRootId: m.threadRootId?.lowercased(), text: file.name,
                              author: author(of: m, store: store), authorMemberId: m.authorMemberId, isAgent: m.isAgent, createdAt: m.createdAt, place: "", file: file)
            }
        }
    }

    private static func sent(in channelId: String?) async throws -> [TeamChatMessage] {
        guard let ws = AppAPI.workspace?.uuidString.lowercased() else { return [] }
        var query = SupabaseManager.shared.client.from("team_chat_message").select().eq("workspace_id", value: ws).is("deleted_at", value: nil).neq("attachments", value: "[]")
        if let channelId { query = query.eq("channel_id", value: channelId) }
        return try await query.order("created_at", ascending: false).limit(mostFiles).execute().value
    }

    static func messages(_ ids: [String], store: TeamChatStore) async -> [String: TeamChatMessage] {
        guard !ids.isEmpty else { return [:] }
        #if DEBUG
        if PreviewServer.on { return TeamChatFixture.read(ids) }
        #endif
        let rows: [TeamChatMessage]? = try? await SupabaseManager.shared.client.from("team_chat_message").select().in("id", values: ids).execute().value
        return Dictionary((rows ?? []).map { ($0.id.lowercased(), $0) }) { a, _ in a }
    }

    /// The teammate's own contact: their address and their page.
    struct Contact: Decodable { let id: String; let email: String? }
    static func contact(of memberId: String) async -> Contact? {
        #if DEBUG
        if PreviewServer.on { return Contact(id: "theo", email: "theo@fernhillflowers.example") }
        #endif
        guard let ws = AppAPI.workspace?.uuidString.lowercased() else { return nil }
        let rows: [Contact]? = try? await SupabaseManager.shared.client.from("contact").select("id, email").eq("workspace_id", value: ws).eq("member_id", value: memberId).limit(1).execute().value
        return rows?.first
    }

    // MARK: The last searches

    private static let kept = "ni.teamchat.searches"

    private static var key: String? {
        guard let person = TeamChatStore.shared.userId, let space = AppAPI.workspace else { return nil }
        return TeamChatRecent.key(person: person, workspace: space.uuidString)
    }

    private static func all() -> [String: [String]] { UserDefaults.standard.dictionary(forKey: kept) as? [String: [String]] ?? [:] }

    static func recent() -> [String] {
        #if DEBUG
        if PreviewServer.on { return ["van", "ribbon", "Theo"] }
        #endif
        return key.flatMap { all()[$0] } ?? []
    }

    static func keep(_ query: String) -> [String] {
        let now = TeamChatRecent.adding(query, to: recent())
        #if DEBUG
        if PreviewServer.on { return now }
        #endif
        if let key { UserDefaults.standard.set(all().merging([key: now]) { _, new in new }, forKey: kept) }
        return now
    }

    static func forget() { UserDefaults.standard.removeObject(forKey: kept) }
}
