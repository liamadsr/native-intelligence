#if DEBUG
import SwiftUI

/// Team calls over made-up people, by the design's page names: no sign-in, no network, no real call.
///
///   xcrun simctl launch <device> com.dial8-iOS-26 -previewApp YES -previewPage PhCallTeam
///
/// Beside the design's pages: `PhCallCards` (every card a call leaves in a conversation), `PhCallShareWide`
/// (a shared screen with the phone on its side) and `PhCallMany`.
struct CallPreview: View {
    static let pages: Set<String> = ["PhRing", "PhCallWait", "PhCallTeam", "PhCallOne", "PhCallShare", "PhCallShareWide",
                                     "PhCallMany", "PhCallListen", "PhCallAdd", "PhCallTold", "PhCallBack", "PhCallCards"]
    let page: String
    @ObservedObject private var center = TeamCallCenter.shared
    @StateObject private var channel = PreviewCalls.conversation(PreviewCalls.channel)
    @StateObject private var direct = PreviewCalls.conversation(PreviewCalls.direct)

    init(page: String) {
        self.page = page
        PreviewCalls.load(page)
    }

    var body: some View {
        switch page {
        case "PhCallAdd":
            if let session = center.session { iOSTeamCallScreen(center: center, session: session, adding: true) }
        case "PhCallTeam":
            if let session = center.session { iOSTeamCallScreen(center: center, session: session, everyone: true) }
        case "PhCallBack", "PhCallTold", "PhCallCards":
            VStack(spacing: 10) {
                Text(page == "PhCallBack" ? "# deliveries" : "# harbor-road").ni(.bar).frame(height: 52)
                ScrollView {
                    VStack(spacing: 10) {
                        if page != "PhCallBack" { ForEach(direct.state.rows) { iOSTeamCallCard(message: $0, model: direct) } }
                        ForEach(channel.state.rows) { iOSTeamCallCard(message: $0, model: channel) }
                    }
                }
                iOSTeamCallBar()
                NIAskBox(ask: NIAsk(placeholder: "Message deliveries"), typing: FocusState<Bool>().projectedValue)
            }
            .padding(.horizontal, 14)
            .background(NI.background.ignoresSafeArea())
            .overlay { if let call = center.confirming { iOSTeamCallTold(center: center, call: call) } }
        default:
            iOSTeamCallOverlay(center: center)
        }
    }
}

@MainActor
private enum PreviewCalls {
    static let me = "f0000000-0000-4000-8000-0000000000a1", theo = "f0000000-0000-4000-8000-0000000000a2"
    static let lena = "f0000000-0000-4000-8000-0000000000a3", dev = "f0000000-0000-4000-8000-0000000000a4"
    static let channel = "c0000000-0000-4000-8000-0000000000a1"
    static let direct = "d0000000-0000-4000-8000-0000000000a1"
    static let call = "b0000000-0000-4000-8000-0000000000a1"
    static let names = [me: "Alex Rivera", theo: "Theo Park", lena: "Lena Ortiz", dev: "Dev Chandra"]

    static func load(_ page: String) {
        let deliveries = TeamChatChannel(id: channel, kind: .channel, name: "deliveries", topic: nil, teamId: nil, dmMemberId: nil, lastMessageAt: nil, archivedAt: nil,
                                         unread: 0, mentions: 0, threadUnread: 0, threadMentions: 0, notify: .all)
        let withTheo = TeamChatChannel(id: direct, kind: .dm, name: nil, topic: nil, teamId: nil, dmMemberId: theo, lastMessageAt: nil, archivedAt: nil,
                                       unread: 0, mentions: 0, threadUnread: 0, threadMentions: 0, notify: .all)
        TeamChatStore.shared.loadFixture(channels: [deliveries, withTheo], members: names.map { TeamChatMember(id: $0.key, userId: nil, displayName: $0.value, avatarUrl: nil) }
            .sorted { $0.name < $1.name }, me: me, agentName: "Joseph")
        let quiet = page == "PhCallListen"
        let rung = page == "PhCallWait" ? [theo, lena] : page == "PhCallAdd" ? [lena] : []
        TeamCallWriting.shared.setPreview(rows(ringing: rung, notes: page != "PhCallWait", recording: page == "PhCallTold" ? "on" : "off"))
        let mine = peer(me, camera: ["PhCallWait", "PhCallTeam", "PhCallOne", "PhCallShare", "PhCallShareWide", "PhCallAdd"].contains(page), mic: !quiet)
        let his = peer(theo, camera: ["PhCallOne", "PhCallAdd"].contains(page), mic: ["PhCallOne", "PhCallAdd"].contains(page))
        let hers = peer(lena, camera: true, speaking: true, screen: page.hasPrefix("PhCallShare") || page == "PhCallTeam")
        if page == "PhCallShareWide" { PhoneTurn.shared.setPreview(.degrees(90)) }
        let center = TeamCallCenter.shared
        switch page {
        case "PhRing":
            center.loadFixture(session: nil, expanded: false, ring: TeamCallIncoming(ringId: "a0000000-0000-4000-8000-0000000000a1", callId: call, channelId: channel, workspaceId: "w",
                                                                                     callerName: "Theo Park · #deliveries", channelKind: .dm, channelName: nil, video: false, secondsLeft: 40))
        case "PhCallWait": center.loadFixture(session: session("#deliveries", [mine], minutes: 0), expanded: true)
        case "PhCallOne": center.loadFixture(session: session("Theo Park", [mine, his], kind: .dm, minutes: 2.6), expanded: true)
        case "PhCallAdd": center.loadFixture(session: session("#deliveries", [mine, his], minutes: 2.6), expanded: true)
        case "PhCallMany":
            let more = (1 ... 6).map { TeamCallPeer(identity: "guest-\($0)", name: "Guest With A Long Name \($0)", isLocal: false, micOn: $0 % 2 == 0, joinedAt: .now) }
            center.loadFixture(session: session("#everyone-at-the-flower-shop-and-friends", [mine, his, hers] + more, minutes: 71), expanded: true)
        case "PhCallBack": center.loadFixture(session: session("#deliveries", [mine, his, hers], minutes: 4.2), expanded: false)
        case "PhCallTold", "PhCallCards":
            center.loadFixture(session: nil, expanded: false)
            if page == "PhCallTold" { center.confirming = TeamCallConfirm(channelId: channel, callId: call, kind: .channel, label: "#harbor-road", line: "This call is being recorded") }
        default: center.loadFixture(session: session("#deliveries", [mine, his, hers], minutes: 6.67, reconnecting: quiet, denied: quiet), expanded: true)
        }
    }

    static func peer(_ id: String, camera: Bool = false, mic: Bool = true, speaking: Bool = false, screen: Bool = false) -> TeamCallPeer {
        TeamCallPeer(identity: id, name: names[id]!, isLocal: id == me, isSpeaking: speaking, micOn: mic, cameraOn: camera, sharingScreen: screen,
                     joinedAt: Date(timeIntervalSince1970: id == lena ? 1 : 2))
    }

    static func session(_ label: String, _ peers: [TeamCallPeer], kind: TeamChatChannelKind = .channel, minutes: Double,
                        reconnecting: Bool = false, denied: Bool = false) -> TeamCallSession {
        let session = TeamCallSession(uuid: UUID(), callId: call, channelId: channel, channelKind: kind, label: label)
        let mine = peers.first(where: \.isLocal)
        var events: [TeamCallSessionState.Event] = [.connected(at: .now.addingTimeInterval(-minutes * 60)), .mic(denied ? .denied : mine?.micOn == true ? .on : .off),
                                                    .camera(mine?.cameraOn == true ? .on : .off)]
        if reconnecting { events.append(.reconnecting) }
        session.loadFixture(peers: peers, events: events)
        return session
    }

    /// The rows of `team_call` the app reads, as the database gives them.
    static func rows(ringing: [String], notes: Bool, recording: String) -> [TeamCallRow] {
        let list = ringing.map { "\"\($0)\"" }.joined(separator: ",")
        let json = """
        [{"id":"\(call)","status":"live","notes":\(notes),"notes_state":"capturing","capture_id":"d1000000-0000-4000-8000-000000000001","recording":"\(recording)","ringing":[\(list)],"declined":[]},
         {"id":"\(id(2))","status":"ended","notes":false,"notes_state":"ready","capture_id":"d1000000-0000-4000-8000-000000000002","recording":"off","ringing":[],"declined":[]}]
        """
        return (try? JSONDecoder().decode([TeamCallRow].self, from: Data(json.utf8))) ?? []
    }

    static func id(_ n: Int) -> String { String(format: "b0000000-0000-4000-8000-%012d", n) }

    /// A channel's calls (one over, one going on), or a direct message's (missed, declined, not answered).
    static func conversation(_ channel: String) -> TeamChatConversationModel {
        let model = TeamChatConversationModel(channelId: channel, store: .shared)
        func ago(_ minutes: Double) -> String { TeamChatTime.now(.now.addingTimeInterval(-minutes * 60)) }
        func ended(_ n: Int, by: String, seconds: Int, peak: Int, declined: [String] = []) -> TeamCallView {
            var call = TeamCall(id: id(n), channelId: channel, messageId: "m\(n)", startedBy: by, status: .ended, startedAt: ago(100), endedAt: ago(90),
                                durationSeconds: seconds, participantCount: 0, peakParticipants: peak)
            call.declined = declined
            return TeamCallView(call: call, participants: [])
        }
        let inIt = TeamCallCenter.shared.session != nil
        let people = ([theo, lena] + (inIt ? [me] : [])).map { TeamCallParticipant(callId: call, memberId: $0, state: "joined", joinedAt: ago(5), leftAt: nil) }
        let live = TeamCallView(call: TeamCall(id: call, channelId: channel, messageId: "m9", startedBy: theo, status: .live, startedAt: ago(5),
                                               participantCount: people.count, peakParticipants: people.count), participants: people)
        let calls = channel == direct
            ? [ended(1, by: theo, seconds: 20, peak: 1), ended(3, by: theo, seconds: 9, peak: 1, declined: [me]), ended(4, by: me, seconds: 40, peak: 1)]
            : [ended(2, by: theo, seconds: 754, peak: 3), live]
        let messages = calls.enumerated().map { n, view in
            TeamChatMessage(id: "m\(n)", channelId: channel, authorMemberId: view.call.startedBy, body: view.call.status == .live ? "Started a call" : "Call ended",
                            createdAt: ago(100 - Double(n)), kind: "call", callId: view.call.id)
        }
        model.loadFixture(TeamChatMessagesResponse(messages: messages, threads: [], reactions: [], root: nil, calls: calls))
        return model
    }
}

/// Stands in for a camera or a shared screen, drawn.
struct PreviewCallVideo: View {
    let tile: TeamCallTile

    var body: some View {
        if tile.kind == .screen {
            VStack(alignment: .leading, spacing: 0) {
                Text("Spring price list").font(.system(size: 17, weight: .semibold)).padding(.bottom, 10)
                ForEach([("Peonies, 10", "$54"), ("White roses, 12", "$48"), ("Tulips, 24", "$36"), ("Ranunculus, 10", "$32"), ("Eucalyptus", "$9")], id: \.0) { row in
                    HStack { Text(row.0); Spacer(); Text(row.1) }.font(.system(size: 14)).padding(.vertical, 9).overlay(alignment: .top) { Color.black.opacity(0.1).frame(height: 1) }
                }
            }
            .foregroundStyle(.black)
            .padding(18)
            .frame(maxWidth: 420)
            .background(.white, in: RoundedRectangle(cornerRadius: 12))
            .padding(20)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        } else {
            let look: (wall: UInt32, skin: UInt32, shirt: UInt32) = tile.isLocal ? (0x2C4A7A, 0xDCA47C, 0xB8C8DF) : tile.name.hasPrefix("Lena") ? (0x55386A, 0xE0AE8B, 0xEAC8A8) : (0x24584C, 0xC58E68, 0xDADCCD)
            GeometryReader { box in
                let w = min(box.size.width, box.size.height * 0.62)
                ZStack(alignment: .bottom) {
                    NI.dyn(look.wall, look.wall)
                    UnevenRoundedRectangle(topLeadingRadius: w * 0.35, topTrailingRadius: w * 0.35).fill(NI.dyn(look.shirt, look.shirt)).frame(width: w * 0.88, height: w * 0.45)
                    Capsule().fill(NI.dyn(look.skin, look.skin)).frame(width: w * 0.17, height: w * 0.3).padding(.bottom, w * 0.37)
                    Ellipse().fill(NI.dyn(0x33241C, 0x33241C)).frame(width: w * 0.4, height: w * 0.48).padding(.bottom, w * 0.6)
                    Ellipse().fill(NI.dyn(look.skin, look.skin)).frame(width: w * 0.35, height: w * 0.42).padding(.bottom, w * 0.56)
                }
            }
        }
    }
}
#endif
