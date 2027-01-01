import Foundation
import Supabase

/// What the channel list's route doesn't say: who is in a call there now, the closed channels, and who a
/// team's channel is for. Read straight from the tables, which show a person only what they may read.
@MainActor
final class TeamChatLatest: ObservableObject {
    static let shared = TeamChatLatest()

    /// Channel → the members in a call there.
    @Published private(set) var inCall: [String: [String]] = [:]
    /// Channel → that call.
    @Published private(set) var calls: [String: String] = [:]
    /// Team → its members, for the channels made for one team.
    @Published private(set) var teams: [String: [String]] = [:]
    @Published private(set) var closed: [TeamChatChannel] = []
    private var workspace: UUID?

    private init() {}

    func refresh(_ store: TeamChatStore) async {
        guard !store.isFixture, let ws = WorkspaceService.shared.workspaceId else { return }
        if ws != workspace { (inCall, calls, closed, teams, workspace) = ([:], [:], [], [:], ws) }
        let client = SupabaseManager.shared.client
        let id = ws.uuidString.lowercased()

        // Each part stands alone: one that can't be read is only left out.
        async let live: [TeamCall]? = try? client.from("team_call").select().eq("workspace_id", value: id).is("ended_at", value: nil).limit(20).execute().value
        async let old: [ClosedRow]? = try? client.from("team_chat_channel").select("id, name, topic, last_message_at, archived_at").eq("workspace_id", value: id)
            .eq("kind", value: "channel").not("archived_at", operator: .is, value: "null").order("archived_at", ascending: false).limit(50).execute().value
        let teamIds = Array(Set(store.channels.compactMap { $0.teamId?.lowercased() }))
        async let inTeams: [TeamRow]? = teamIds.isEmpty ? [] : try? client.from("team_member").select("team_id, member_id").in("team_id", values: teamIds).execute().value
        let (calls, gone, seats) = await (live, old, inTeams)

        var people: [TeamCallParticipant] = []
        if let calls, !calls.isEmpty {
            people = (try? await client.from("team_call_participant").select().in("call_id", values: calls.map(\.id)).execute().value) ?? []
        }
        guard ws == WorkspaceService.shared.workspaceId, !Task.isCancelled else { return }
        if let seats { teams = Dictionary(grouping: seats, by: { $0.team_id.lowercased() }).mapValues { $0.map { $0.member_id.lowercased() } } }
        if let calls {
            self.calls = Dictionary(calls.map { ($0.channelId.lowercased(), $0.id) }, uniquingKeysWith: { a, _ in a })
            inCall = calls.reduce(into: [:]) { all, call in
                let here = people.filter { $0.callId == call.id && $0.isIn }.map { $0.memberId.lowercased() }
                if !here.isEmpty { all[call.channelId.lowercased()] = here }
            }
        }
        if let gone { closed = gone.map(\.channel) }
    }

    private struct TeamRow: Decodable { let team_id: String; let member_id: String }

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

    #if DEBUG
    func loadFixture(inCall: [String: [String]], closed: [TeamChatChannel]) {
        self.inCall = inCall
        calls = inCall.mapValues { _ in "the call" }
        self.closed = closed
    }
    #endif
}
