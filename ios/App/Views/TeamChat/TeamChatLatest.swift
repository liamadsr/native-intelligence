import Foundation
import Supabase

/// What the channel list's route doesn't say: each conversation's last words, who is in a call there now,
/// and the closed channels. Read straight from the tables, which show a person only what they may read.
@MainActor
final class TeamChatLatest: ObservableObject {
    static let shared = TeamChatLatest()

    @Published private(set) var messages: [String: TeamChatMessage] = [:]
    /// Channel → the members in a call there.
    @Published private(set) var inCall: [String: [String]] = [:]
    @Published private(set) var closed: [TeamChatChannel] = []
    private var workspace: UUID?

    private init() {}

    func refresh(_ store: TeamChatStore) async {
        guard !store.isFixture, let ws = WorkspaceService.shared.workspaceId else { return }
        if ws != workspace { (messages, inCall, closed, workspace) = ([:], [:], [], ws) }
        let client = SupabaseManager.shared.client
        let id = ws.uuidString.lowercased()

        // Each part stands alone: one that can't be read is only left out.
        async let words: [TeamChatMessage]? = try? client.from("team_chat_message").select().eq("workspace_id", value: id)
            .is("thread_root_id", value: nil).is("deleted_at", value: nil).order("created_at", ascending: false).limit(200).execute().value
        async let live: [TeamCall]? = try? client.from("team_call").select().eq("workspace_id", value: id).is("ended_at", value: nil).limit(20).execute().value
        async let old: [ClosedRow]? = try? client.from("team_chat_channel").select("id, name, topic, last_message_at, archived_at").eq("workspace_id", value: id)
            .eq("kind", value: "channel").not("archived_at", operator: .is, value: "null").order("archived_at", ascending: false).limit(50).execute().value
        let (found, calls, gone) = await (words, live, old)

        var people: [TeamCallParticipant] = []
        if let calls, !calls.isEmpty {
            people = (try? await client.from("team_call_participant").select().in("call_id", values: calls.map(\.id)).execute().value) ?? []
        }
        guard ws == WorkspaceService.shared.workspaceId, !Task.isCancelled else { return }
        if let found { messages = Dictionary(found.map { ($0.channelId.lowercased(), $0) }, uniquingKeysWith: { newest, _ in newest }) }
        if let calls {
            inCall = calls.reduce(into: [:]) { all, call in
                let here = people.filter { $0.callId == call.id && $0.isIn }.map { $0.memberId.lowercased() }
                if !here.isEmpty { all[call.channelId.lowercased()] = here }
            }
        }
        if let gone { closed = gone.map(\.channel) }
    }

    private struct ClosedRow: Decodable {
        let id: String
        let name: String?
        let topic: String?
        let last_message_at: String?
        let archived_at: String?
        var channel: TeamChatChannel {
            TeamChatChannel(id: id.lowercased(), kind: .channel, name: name, topic: topic, teamId: nil, dmMemberId: nil, lastMessageAt: last_message_at,
                            archivedAt: archived_at, unread: 0, mentions: 0, threadUnread: 0, threadMentions: 0, notify: .muted)
        }
    }

    /// "Theo: I can take Larkspur at 7", "You: enjoy Friday off"; in a DM the other person needs no name.
    nonisolated static func line(_ m: TeamChatMessage, names: [String: String], me: String?, dm: Bool) -> String {
        let words = m.body.split(whereSeparator: \.isWhitespace).joined(separator: " ")
        let said = m.isCall ? "A call" : words.isEmpty ? (m.attachments.first?.isImage == true ? "A photo" : "A file") : words
        if m.isAgent { return "\(m.agentName ?? "Agent"): \(said)" }
        if m.isGuest { return "\(m.guestName ?? "Guest"): \(said)" }
        if m.authorMemberId != nil, m.authorMemberId == me { return "You: \(said)" }
        guard !dm, let name = m.authorMemberId.flatMap({ names[$0] })?.split(separator: " ").first else { return said }
        return "\(name): \(said)"
    }

    #if DEBUG
    func loadFixture(messages: [TeamChatMessage], inCall: [String: [String]], closed: [TeamChatChannel]) {
        self.messages = Dictionary(messages.map { ($0.channelId, $0) }, uniquingKeysWith: { a, _ in a })
        self.inCall = inCall
        self.closed = closed
    }
    #endif
}
