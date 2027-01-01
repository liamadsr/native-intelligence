//
//  TeamChatSearch.swift
//  Native Intelligence
//
//  Team chat's own search, without the network: the words typed (split as
//  the server splits them, each one the start of a word), what they light up,
//  people, channels and files found on the phone, narrowing what came back by
//  who, where and when, and the searches kept on this phone.
//  Foundation only, tested by Scripts/test-team-chat.sh.
//

import Foundation

enum TeamChatSearch {
    /// The most the server hands back.
    static let most = 25

    static func words(_ query: String) -> [String] {
        query.lowercased().split { !$0.isLetter && !$0.isNumber }.map(String.init)
    }

    /// Fewer than two letters finds nothing.
    static func ready(_ query: String) -> Bool { words(query).joined().count >= 2 }

    /// The places a typed word begins a word of the text, in order.
    static func marks(in text: String, for query: String) -> [Range<String.Index>] {
        let words = words(query).sorted { $0.count > $1.count }
        guard !words.isEmpty else { return [] }
        var found: [Range<String.Index>] = []
        var at = text.startIndex
        while at < text.endIndex {
            let begins = at == text.startIndex || !isWord(text[text.index(before: at)])
            if begins, isWord(text[at]),
               let hit = words.lazy.compactMap({ text.range(of: $0, options: [.anchored, .caseInsensitive, .diacriticInsensitive], range: at..<text.endIndex) }).first, !hit.isEmpty {
                found.append(hit)
                at = hit.upperBound
            } else {
                at = text.index(after: at)
            }
        }
        return found
    }

    private static func isWord(_ c: Character) -> Bool { c.isLetter || c.isNumber }

    /// Every typed word begins a word in one of these.
    static func matches(_ texts: [String?], _ query: String) -> Bool {
        let words = words(query)
        return !words.isEmpty && words.allSatisfy { word in texts.contains { $0.map { !marks(in: $0, for: word).isEmpty } ?? false } }
    }
}

/// A message or a file the search found.
struct TeamChatFound: Identifiable, Equatable {
    /// The message's.
    let messageId: String
    let channelId: String
    let threadRootId: String?
    var text: String
    var author: String
    /// Nil until the message itself is read, and for an agent's or a guest's.
    var authorMemberId: String?
    var isAgent = false
    let createdAt: String
    /// What the server calls the place, for a conversation the list doesn't know.
    var place: String
    /// The words were found in a file sent there.
    var inFile = false
    var file: TeamChatAttachment?

    var id: String { file.map { "\(messageId)/\($0.path)" } ?? (inFile ? "\(messageId)/file" : messageId) }
}

/// Who, where and when.
struct TeamChatNarrow: Hashable {
    enum Who: Hashable { case anyone, member(String), agent }
    enum When: String, CaseIterable, Hashable {
        case any = "Any time", today = "Today", week = "This week", older = "Older"
    }

    var from = Who.anyone
    /// A channel's or a direct message's id.
    var place: String?
    var when = When.any

    var isOn: Bool { self != TeamChatNarrow() }

    func keeps(_ found: TeamChatFound, names: [String: String] = [:], now: Date = Date(), calendar: Calendar = .current) -> Bool {
        switch from {
        case .anyone: break
        case .agent: if !found.isAgent { return false }
        case .member(let id):
            // Before the message itself is read there is only the name.
            if found.isAgent || (found.authorMemberId.map { $0 != id } ?? (names[id] != found.author)) { return false }
        }
        if let place, found.channelId != place { return false }
        guard when != .any else { return true }
        guard let date = TeamChatTime.date(found.createdAt) else { return false }
        let today = calendar.startOfDay(for: now)
        let week = calendar.date(byAdding: .day, value: -6, to: today) ?? today
        switch when {
        case .any: return true
        case .today: return date >= today
        case .week: return date >= week
        case .older: return date < week
        }
    }
}

/// The last searches, for one person in one workspace.
enum TeamChatRecent {
    static let limit = 5

    static func key(person: String, workspace: String) -> String { "\(person.lowercased())|\(workspace.lowercased())" }

    /// The newest first; the same words again only move up.
    static func adding(_ query: String, to kept: [String]) -> [String] {
        let words = query.split(whereSeparator: \.isWhitespace).joined(separator: " ")
        guard TeamChatSearch.ready(words) else { return kept }
        return Array(([words] + kept.filter { $0.caseInsensitiveCompare(words) != .orderedSame }).prefix(limit))
    }
}
