//
//  TeamChatList.swift
//  Native Intelligence
//
//  What team chat's pages show, decided without drawing any of it: the
//  numbers on the list, which rows stay when a section is folded, where the
//  "New" line stands, what the Unread and Threads pages hold, and who can read a
//  channel. Foundation only, tested by Scripts/test-team-chat.sh.
//

import Foundation

enum TeamChatList {
    enum Section: String, CaseIterable { case channels, people }

    /// The number on a row: what was said there since the person looked. A muted one counts only what
    /// mentions them. Replies in threads have a card of their own.
    static func count(_ c: TeamChatChannel) -> Int { c.notify == .muted ? c.mentions : c.unread }

    /// A folded section still shows what is new in it.
    static func visible(_ channels: [TeamChatChannel], folded: Bool) -> [TeamChatChannel] {
        folded ? channels.filter { count($0) > 0 } : channels
    }

    static func unread(_ channels: [TeamChatChannel]) -> Int { channels.reduce(0) { $0 + count($1) } }

    /// The threads with something new, in the channels the list knows. In a muted channel only one that mentions the person.
    static func threads(_ threads: [TeamChatThreadUnread], in channels: [TeamChatChannel]) -> [TeamChatThreadUnread] {
        let muted = Dictionary(channels.map { ($0.id, $0.notify == .muted) }) { a, _ in a }
        return threads.filter { t in muted[t.channelId].map { $0 ? t.mentions > 0 : t.unread > 0 } ?? false }
    }

    /// The sections folded on this phone, as one line of text and back.
    static func folded(_ kept: String) -> Set<Section> { Set(kept.split(separator: ",").compactMap { Section(rawValue: String($0)) }) }
    static func toggling(_ section: Section, in kept: String) -> String {
        folded(kept).symmetricDifference([section]).map(\.rawValue).sorted().joined(separator: ",")
    }
}

enum TeamChatNew {
    private static func fromOthers(_ m: TeamChatMessage, me: String?) -> Bool {
        !m.isDeleted && !(m.authorKind == "member" && m.authorMemberId == me)
    }

    /// The first message the person hasn't seen: the last `count` from others, as the server counts them.
    /// Nil when nothing is new, or when it is further up than what is loaded.
    static func first(in rows: [TeamChatMessage], count: Int, me: String?) -> String? {
        guard count > 0 else { return nil }
        let others = rows.filter { fromOthers($0, me: me) }
        return others.count >= count ? others[others.count - count].id : nil
    }

    /// What the Unread page shows of one channel: its newest new messages, and how many more there are.
    static func messages(_ rows: [TeamChatMessage], of c: TeamChatChannel, me: String?, limit: Int = 10) -> (shown: [TeamChatMessage], more: Int) {
        let count = TeamChatList.count(c)
        let new = rows.filter { fromOthers($0, me: me) && (c.notify != .muted || (me.map($0.mentions.contains) ?? false)) }.suffix(count)
        let shown = Array(new.suffix(limit))
        return (shown, max(0, count - shown.count))
    }

    /// What a thread's card shows: every new reply up to four, two at least, and how many are between them and the root.
    static func replies(_ rows: [TeamChatMessage], unread: Int) -> (hidden: Int, shown: [TeamChatMessage]) {
        let shown = Array(rows.suffix(max(2, min(4, unread))))
        return (rows.count - shown.count, shown)
    }
}

enum TeamChatPeople {
    /// Who can read a channel: everyone, or the team it was made for. Nil while that team isn't known.
    static func readers(of c: TeamChatChannel, members: [TeamChatMember], teams: [String: [String]]) -> [TeamChatMember]? {
        guard let team = c.teamId?.lowercased() else { return members }
        return teams[team].map { ids in members.filter { ids.contains($0.id) } }
    }

    /// "3 people and Joseph", under a channel's name.
    static func line(_ count: Int?, agent: String) -> String {
        guard let count else { return "One team and \(agent)" }
        return "\(count == 1 ? "1 person" : "\(count) people") and \(agent)"
    }

    static func first(_ name: String) -> String { name.split(separator: " ").first.map(String.init) ?? name }
}

/// A channel's name and topic, as they can be saved.
struct TeamChatChannelWords: Equatable {
    let name: String
    let topic: String

    enum Problem: Error, Equatable {
        case name, taken(String), topic
        var words: String {
            switch self {
            case .name: "Pick a shorter name."
            case .taken(let name): "There’s already a channel called \(name)."
            case .topic: "Keep what it’s for to 250 letters."
            }
        }
    }

    static func check(name: String, topic: String, others: [TeamChatChannel]) -> Result<TeamChatChannelWords, Problem> {
        guard let tidy = TeamChatChannelName.tidy(name) else { return .failure(.name) }
        if others.contains(where: { $0.kind == .channel && $0.name?.caseInsensitiveCompare(tidy) == .orderedSame }) { return .failure(.taken(tidy)) }
        let about = topic.trimmingCharacters(in: .whitespacesAndNewlines)
        return about.count <= 250 ? .success(TeamChatChannelWords(name: tidy, topic: about)) : .failure(.topic)
    }
}
