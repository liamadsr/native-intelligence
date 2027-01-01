//
//  iOSTeamChatPreview.swift
//  Native Intelligence
//
//  DEBUG only: team chat's screens over made-up people and messages, with no
//  sign-in and no network, so they can be looked at and screenshotted in the
//  Simulator:
//
//    xcrun simctl launch <device> com.dial8-iOS-26 -previewTeamChat YES \
//      -previewTeamChatScreen list|conversation|focus|thread|mention
//

#if DEBUG
import SwiftUI

struct iOSTeamChatPreview: View {
    private let screen = UserDefaults.standard.string(forKey: "previewTeamChatScreen") ?? "list"
    @StateObject private var conversation = TeamChatFixture.conversation(mentioning: false)
    @StateObject private var focused = TeamChatFixture.conversation(mentioning: false, focus: true)
    @StateObject private var mentioning = TeamChatFixture.conversation(mentioning: true)
    @StateObject private var thread = TeamChatFixture.thread()

    init() {
        TeamChatFixture.fillStore()
    }

    var body: some View {
        NavigationStack {
            switch screen {
            case "conversation": iOSTeamChatConversationView(model: conversation)
            case "focus": iOSTeamChatConversationView(model: focused)
            case "mention": iOSTeamChatConversationView(model: mentioning)
            case "thread": iOSTeamChatThreadView(model: thread)
            default: iOSTeamChatListView()
            }
        }
    }
}

@MainActor
enum TeamChatFixture {
    static let me = "f0000000-0000-4000-8000-000000000001"
    static let ana = "f0000000-0000-4000-8000-000000000002"
    static let mara = "f0000000-0000-4000-8000-000000000003"
    static let ben = "f0000000-0000-4000-8000-000000000004"
    static let launch = "c0000000-0000-4000-8000-000000000001"
    static let root = "e0000000-0000-4000-8000-000000000003"

    static let members = [
        TeamChatMember(id: ana, userId: nil, displayName: "Ana Ruiz", avatarUrl: nil),
        TeamChatMember(id: ben, userId: nil, displayName: "Ben Okafor", avatarUrl: nil),
        TeamChatMember(id: mara, userId: nil, displayName: "Mara Chen", avatarUrl: nil),
        TeamChatMember(id: me, userId: nil, displayName: "Theo Park", avatarUrl: nil),
    ]

    static func ago(_ minutes: Double) -> String { TeamChatTime.now(Date().addingTimeInterval(-minutes * 60)) }

    static func channel(_ id: String, _ name: String?, kind: TeamChatChannelKind = .channel, dm: String? = nil, topic: String? = nil, last: Double,
                        unread: Int = 0, mentions: Int = 0, threadUnread: Int = 0, notify: TeamChatNotifyLevel? = nil) -> TeamChatChannel {
        TeamChatChannel(id: id, kind: kind, name: name, topic: topic, teamId: nil, dmMemberId: dm, lastMessageAt: ago(last), archivedAt: nil,
                        unread: unread, mentions: mentions, threadUnread: threadUnread, threadMentions: 0,
                        notify: notify ?? TeamChatNotifyLevel.defaultLevel(for: kind))
    }

    static func fillStore() {
        TeamChatStore.shared.loadFixture(channels: [
            channel(launch, "launch", topic: "Spring catalogue, ships 14 March", last: 4, unread: 3, mentions: 1),
            channel("c0000000-0000-4000-8000-000000000002", "design", last: 38, unread: 5),
            channel("c0000000-0000-4000-8000-000000000003", "general", last: 70, unread: 12, notify: .muted),
            channel("c0000000-0000-4000-8000-000000000004", "ops", topic: "Shipping, stock, the studio", last: 60 * 26),
            channel("d0000000-0000-4000-8000-000000000001", nil, kind: .dm, dm: ana, last: 12, unread: 2),
            channel("d0000000-0000-4000-8000-000000000002", nil, kind: .dm, dm: mara, last: 60 * 5, threadUnread: 1),
            channel("d0000000-0000-4000-8000-000000000003", nil, kind: .dm, dm: me, last: 60 * 50),
        ], members: members, me: me, agentName: "Juniper")
    }

    static func msg(_ n: Int, by: String?, _ body: String, at: Double, agentFor: String? = nil, thread: String? = nil, mentions: [String] = [],
                    files: [TeamChatAttachment] = [], preview: TeamChatLinkPreview? = nil, edited: Bool = false, deleted: Bool = false) -> TeamChatMessage {
        TeamChatMessage(
            id: String(format: "e0000000-0000-4000-8000-%012d", n), channelId: launch,
            authorKind: agentFor == nil ? "member" : "agent", authorMemberId: agentFor == nil ? by : nil,
            agentForMemberId: agentFor, agentName: agentFor == nil ? nil : "Juniper", threadRootId: thread,
            body: deleted ? "" : body, mentions: mentions, attachments: files, linkPreview: preview,
            createdAt: ago(at), editedAt: edited ? ago(at - 1) : nil, deletedAt: deleted ? ago(at - 2) : nil
        )
    }

    /// `focus`: opened at the thread's root, as a tapped push opens a message (scrolled there, marked a moment).
    static func conversation(mentioning: Bool, focus: Bool = false) -> TeamChatConversationModel {
        let model = TeamChatConversationModel(channelId: launch, focusMessageId: focus ? root : nil, store: .shared)
        let photo = TeamChatAttachment(path: "\(launch)/u/a.jpg", name: "Photo.jpg", size: 412_000, type: "image/jpeg", width: 1600, height: 1000)
        let pdf = TeamChatAttachment(path: "\(launch)/u/b.pdf", name: "Spring catalogue v3.pdf", size: 3_400_000, type: "application/pdf")
        let messages = [
            msg(1, by: ana, "Morning! Proofs for the spring catalogue came back from the printer.", at: 62),
            msg(2, by: ana, "Cover shot from yesterday's session:", at: 61, files: [photo]),
            msg(3, by: mara, "Love the light on that one. Can we push the deadline for the inside pages to Friday?", at: 45),
            msg(4, by: ben, "Here's the layout with the new grid", at: 30, files: [pdf], edited: true),
            msg(5, by: ben, "", at: 29, deleted: true),
            msg(6, by: ana, "Printer's spec sheet, for the paper weights: https://printshop.example/specs", at: 18,
                preview: TeamChatLinkPreview(url: "https://printshop.example/specs", site: "Northgate Print", title: "Paper stocks and finishes", description: "Weights, coatings and lead times for catalogue runs, updated for spring.", image: nil)),
            msg(7, by: mara, "@Theo Park can you sign off on the cover by end of day?", at: 6, mentions: [me]),
            msg(8, by: nil, "Theo, the printer needs the final files by Thursday 5pm to hold the 14 March ship date. Mara's layout is the latest.", at: 4, agentFor: me),
        ]
        let page = TeamChatMessagesResponse(
            messages: messages,
            threads: [TeamChatThreadSummary(rootId: root, channelId: launch, replyCount: 4, lastReplyAt: ago(9), participantIds: [ben, ana, me])],
            reactions: [
                TeamChatReaction(messageId: messages[1].id, memberId: mara, emoji: "😍", active: true),
                TeamChatReaction(messageId: messages[1].id, memberId: ben, emoji: "😍", active: true),
                TeamChatReaction(messageId: messages[1].id, memberId: me, emoji: "🔥", active: true),
                TeamChatReaction(messageId: messages[3].id, memberId: ana, emoji: "👀", active: true),
                TeamChatReaction(messageId: messages[6].id, memberId: ana, emoji: "👍", active: true),
            ],
            root: nil
        )
        let pending = mentioning ? [] : [TeamChatPendingSend(clientId: "k1", channelId: launch, threadRootId: nil, body: "On it, I'll look after lunch", mentions: [], mentionsAgent: false, attachments: [], createdAt: TeamChatTime.now())]
        model.loadFixture(page, pending: pending, typing: mentioning ? nil : "Ana Ruiz is typing…", draft: mentioning ? "Looping in @" : "")
        return model
    }

    static func thread() -> TeamChatConversationModel {
        let model = TeamChatConversationModel(channelId: launch, threadRootId: root, store: .shared)
        let rootMessage = msg(3, by: mara, "Love the light on that one. Can we push the deadline for the inside pages to Friday?", at: 45)
        let replies = [
            msg(11, by: ben, "Friday works for me if the printer can still hold the slot.", at: 40, thread: root),
            msg(12, by: ana, "I'll ask them this morning.", at: 33, thread: root),
            msg(13, by: ana, "They can do Friday noon, not later.", at: 12, thread: root),
            msg(14, by: me, "Friday noon it is. I'll tell the photographer.", at: 9, thread: root),
        ]
        let page = TeamChatMessagesResponse(
            messages: replies, threads: nil,
            reactions: [TeamChatReaction(messageId: replies[2].id, memberId: mara, emoji: "🙏", active: true), TeamChatReaction(messageId: replies[2].id, memberId: me, emoji: "🙏", active: true)],
            root: rootMessage
        )
        model.loadFixture(page, typing: "Mara Chen is typing…")
        return model
    }

    // MARK: The flower shop, for the design's pages

    nonisolated static let deliveries = "c1000000-0000-4000-8000-000000000001"
    static let easter = "c1000000-0000-4000-8000-000000000004"
    static let christmas = "c1000000-0000-4000-8000-000000000005"
    static let alex = "f1000000-0000-4000-8000-000000000001"
    static let theo = "f1000000-0000-4000-8000-000000000002"
    static let lena = "f1000000-0000-4000-8000-000000000003"
    /// The message the design holds.
    static let held = "e1000000-0000-4000-8000-000000000002"

    private static func at(_ hour: Int, _ minute: Int, day: Int = 0) -> String {
        let start = Calendar.current.date(byAdding: .day, value: day, to: Calendar.current.startOfDay(for: .now))!
        return TeamChatTime.now(start.addingTimeInterval(Double(hour * 3600 + minute * 60)))
    }

    private static func said(_ n: Int, _ by: String?, _ body: String, _ time: String, channel: String = deliveries, thread: String? = nil, mentions: [String] = [], guest: String? = nil) -> TeamChatMessage {
        TeamChatMessage(id: String(format: "e1000000-0000-4000-8000-%012d", n), channelId: channel, authorKind: guest != nil ? "guest" : by == nil ? "agent" : "member",
                        authorMemberId: by, agentForMemberId: guest == nil && by == nil ? alex : nil, agentName: guest == nil && by == nil ? "Joseph" : nil,
                        threadRootId: thread, body: body, mentions: mentions, createdAt: time, guestName: guest)
    }

    static let toTheo = "d1000000-0000-4000-8000-000000000001"
    static let toLena = "d1000000-0000-4000-8000-000000000002"
    static let toMe = "d1000000-0000-4000-8000-000000000003"
    static let orders = "c1000000-0000-4000-8000-000000000006"

    static func fillShop() {
        guard TeamChatStore.shared.me != alex else { return }
        func one(_ id: String, _ name: String?, _ topic: String?, _ time: String?, dm: String? = nil, unread: Int = 0, closed: String? = nil, muted: Bool = false) -> TeamChatChannel {
            TeamChatChannel(id: id, kind: dm == nil ? .channel : .dm, name: name, topic: topic, teamId: nil, dmMemberId: dm, lastMessageAt: time, archivedAt: closed,
                            unread: unread, mentions: 0, threadUnread: 0, threadMentions: 0, notify: muted ? .muted : dm == nil ? .mentions : .all, canManage: true)
        }
        let elm = "c1000000-0000-4000-8000-000000000002", harbor = "c1000000-0000-4000-8000-000000000003", spring = "c1000000-0000-4000-8000-000000000007"
        let page = PreviewServer.value("-previewPage")
        // In the channel itself the line stands over three; the list counts two.
        let new = ["PhTeamChat", "PhTeamType", "PhMention", "PhEditMsg", "PhNotSent", "PhTeamFiles"].contains(page) ? 3 : 2
        TeamChatStore.shared.loadFixture(channels: page == "PhTeamNone" ? [] : [
            one(deliveries, "deliveries", "Vans, routes and who’s driving", at(8, 15), unread: page == "PhTeamFrom" ? 0 : new),
            one(elm, "elm-street", "The Elm Street shop", at(16, 0, day: -3)), one(harbor, "harbor-road", "The Harbor Road shop", at(9, 0, day: -4)),
            one(orders, "orders", "What to buy, and from whom", at(9, 0, day: -5)), one(spring, "spring", "Easter to Mother’s Day", at(9, 0, day: -6), muted: true),
            one(toTheo, nil, nil, at(8, 16), dm: theo, unread: 1), one(toLena, nil, nil, at(16, 0, day: -1), dm: lena), one(toMe, nil, nil, at(6, 40, day: -1), dm: alex),
        ] + (page == "PhChanNew" ? [one(easter, "easter", nil, nil)] : []),
        threads: page == "PhTeamNone" ? [] : [TeamChatThreadUnread(rootId: "e1000000-0000-4000-8000-000000000004", channelId: deliveries, unread: 1, mentions: 0)], members: [
            TeamChatMember(id: theo, userId: nil, displayName: "Theo Park", avatarUrl: nil), TeamChatMember(id: lena, userId: nil, displayName: "Lena Ortiz", avatarUrl: nil),
            TeamChatMember(id: alex, userId: nil, displayName: "Alex Rivera", avatarUrl: nil),
        ], me: alex, agentName: "Joseph")
        TeamChatLatest.shared.loadFixture(inCall: [harbor: [theo, lena]], closed: page == "PhTeamNone" ? [] : [one(christmas, "christmas-2026", nil, at(10, 5, day: -4), closed: at(12, 0, day: -1))])
    }

    /// Messages with files, newest first.
    static var withFiles: [TeamChatMessage] {
        func sent(_ n: Int, _ by: String, _ file: String, _ type: String, _ time: String, _ channel: String) -> TeamChatMessage {
            let ext = file.contains(".") ? "" : ".xlsx"
            return TeamChatMessage(id: String(format: "e1000000-0000-4000-8000-%012d", n), channelId: channel, authorMemberId: by, body: "",
                            attachments: [TeamChatAttachment(path: "a/b/\(file)\(ext)", name: file, size: 200_000, type: type, width: 1600, height: 1860)], createdAt: time)
        }
        return [sent(61, theo, "Route, Thursday.pdf", "application/pdf", at(8, 2), deliveries), sent(62, theo, "Van shelf.jpg", "image/jpeg", at(15, 0, day: -3), deliveries),
                sent(64, theo, "Cooler door.jpg", "image/jpeg", at(15, 0, day: -4), toTheo), sent(63, alex, "Van insurance 2027.pdf", "application/pdf", at(15, 0, day: -9), orders),
                sent(65, alex, "Spring price list", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", at(15, 0, day: -11), deliveries)]
    }

    /// The messages behind what was found: who wrote them, by id.
    static func read(_ ids: [String]) -> [String: TeamChatMessage] {
        let agents = said(1, nil, "", at(8, 14)).id, lenas = said(4, lena, "", at(8, 16)).id
        return Dictionary(ids.map { id in
            (id, TeamChatMessage(id: id, channelId: deliveries, authorKind: id == agents ? "agent" : "member", authorMemberId: id == agents ? nil : id == lenas ? lena : theo,
                                 agentName: id == agents ? "Joseph" : nil, body: "", createdAt: at(8, 14)))
        }) { a, _ in a }
    }

    /// What the search route answers, in its own form.
    static func searched(_ words: String) -> Data {
        let agent = "Joseph", theoName = "Theo Park", lenaName = "Lena Ortiz"
        let all: [(Int, String, String, String, String)] = [(92, theoName, "Do you want the big van?", at(8, 16), toTheo), (21, theoName, "Big van or the small one?", at(8, 19), deliveries),
            (4, lenaName, "I’ll load the van Wednesday night then", at(8, 16), deliveries), (51, theoName, "The van is due for an oil change. Does that go here?", at(9, 0, day: -8), orders),
            (1, agent, "Marcus at Larkspur asked for Thursday at 7 AM. Lena starts at 7:30. @Theo Park could you drive?", at(8, 14), deliveries)]
        let hits = all.filter { TeamChatSearch.matches([$0.2], words) }.map { n, who, text, time, channel in
            ["kind": "team_chat_message", "id": String(format: "e1000000-0000-4000-8000-%012d", n), "title": text, "place": "#", "author": who, "channelId": channel, "createdAt": time, "score": 1] as [String: Any]
        }
        return (try? JSONSerialization.data(withJSONObject: ["query": words, "results": ["team_chat_message": hits]])) ?? Data()
    }

    static func shop(channel: String, focus: String?) -> TeamChatConversationModel {
        fillShop()
        let page = PreviewServer.value("-previewPage")
        let model = TeamChatConversationModel(channelId: channel, focusMessageId: focus, store: .shared)
        func fill(_ messages: [TeamChatMessage], reactions: [TeamChatReaction] = [], replies: Int = 0, newer: Bool = false, pending: [TeamChatPendingSend] = [], draft: String = "", files: [TeamChatAttachment] = []) {
            let threads = replies == 0 ? [] : [TeamChatThreadSummary(rootId: messages.last { $0.authorMemberId == lena }?.id ?? "", channelId: channel, replyCount: replies, lastReplyAt: at(8, 21), participantIds: [theo, alex])]
            model.loadFixture(TeamChatMessagesResponse(messages: messages, threads: threads, reactions: reactions, root: nil, hasNewer: newer), pending: pending, draft: draft, attachments: files)
        }
        func react(_ id: String, _ emoji: String, _ by: [String]) -> [TeamChatReaction] { by.map { TeamChatReaction(messageId: id, memberId: $0, emoji: emoji, active: true) } }
        if channel == easter { fill([]); return model }
        if channel == toMe { fill([said(71, alex, "Ask Ruth about the back door key", at(6, 40, day: -1), channel: toMe)]); return model }
        if channel == toTheo {
            let all = [said(81, theo, "Hand truck’s back. It was in the cooler.", at(16, 2, day: -3), channel: toTheo), said(82, alex, "Of course it was", at(16, 10, day: -3), channel: toTheo),
                       said(83, theo, "I can take Larkspur at 7", at(8, 15), channel: toTheo), said(92, theo, "Do you want the big van?", at(8, 16), channel: toTheo)]
            fill(all, reactions: react(all[1].id, "😂", [theo]))
            return model
        }
        if channel == christmas {
            let last = [said(31, lena, "Last wreath is out the door", at(10, 2, day: -4), channel: christmas), said(32, alex, "214 of them. Thank you both.", at(10, 4, day: -4), channel: christmas),
                        said(33, theo, "I never want to see pine again", at(10, 5, day: -4), channel: christmas)]
            fill(last, reactions: react(last[2].id, "😂", [alex, lena]))
            return model
        }
        if page == "PhTeamFrom" {
            fill([said(41, theo, "Who has the hand truck?", at(16, 2, day: -1)), said(42, lena, "@Alex Rivera the hotel wants the vases back by Friday. Is that us or them?", at(16, 5, day: -1), mentions: [alex]),
                  said(43, nil, "I can drop the Bright Acre boxes at your back door, any day before 9.", at(16, 11, day: -1), guest: "Dev Chandra"),
                  said(44, nil, "Thank you, Dev. Wednesday at 8 is on the calendar.", at(16, 12, day: -1)), said(45, theo, "Found it. It was in the cooler.", at(16, 30, day: -1))], newer: true)
            return model
        }
        var today = [said(1, nil, "Marcus at Larkspur asked for Thursday at 7 AM. Lena starts at 7:30. @Theo Park could you drive?", at(8, 14), mentions: [theo]),
                     said(2, theo, "I can take Larkspur at 7", at(8, 15)), said(3, nil, "Thank you. It’s on your calendar, and Marcus knows.", at(8, 15)),
                     said(4, lena, "I’ll load the van Wednesday night then", at(8, 16))]
        if page == "PhUnread" { today.remove(at: 2) }
        let mine = said(5, alex, page == "PhEditMsg" ? "The big one. The hotel boxes dont fit." : "The big one. The hotel boxes don’t fit in the other.", at(8, 20))
        if ["PhEditMsg", "PhMsgMine"].contains(page) { today.append(mine) }
        let unsent = TeamChatPendingSend(clientId: "k1", channelId: channel, threadRootId: nil, body: "The big van, please", mentions: [], mentionsAgent: false, attachments: [], createdAt: at(8, 20))
        fill(today, reactions: react(held, "👍", [alex, lena]), replies: 3, pending: page == "PhNotSent" ? [unsent] : [], draft: page == "PhMention" ? "The vases can go with @" : page == "PhTeamType" ? "I can meet you there at 6:45" : "",
             files: page == "PhTeamFiles" ? [TeamChatAttachment(path: "a/b/c.jpg", name: "Van shelf.jpg", size: 200_000, type: "image/jpeg")] : [])
        if page == "PhEditMsg" { model.beginEdit(mine); model.draft = "The big one. The hotel boxes don’t fit." }
        return model
    }

    static func shopThread() -> TeamChatConversationModel {
        fillShop()
        let start = said(4, lena, "I’ll load the van Wednesday night then", at(8, 16))
        let model = TeamChatConversationModel(channelId: deliveries, threadRootId: start.id, store: .shared)
        let replies = [said(21, theo, "Big van or the small one?", at(8, 19), thread: start.id), said(22, alex, "The big one. The hotel boxes don’t fit in the other.", at(8, 20), thread: start.id),
                       said(23, theo, "Big it is. Keys are in the drawer.", at(8, 21), thread: start.id)]
        model.loadFixture(TeamChatMessagesResponse(messages: replies, threads: nil, reactions: [lena, theo].map { TeamChatReaction(messageId: replies[2].id, memberId: $0, emoji: "👍", active: true) }, root: start), typing: "Lena is typing…")
        return model
    }

    /// The design's pages of team chat.
    @MainActor static let pages: [String: [AppRoute]] = {
        let channel = AppRoute.team(.channel(id: deliveries, focus: nil))
        let search = AppRoute.team(.search(TeamChatNarrow()))
        let photo = TeamChatAttachment(path: "a/b/c.jpg", name: "Van shelf.jpg", size: 200_000, type: "image/jpeg", width: 1600, height: 1860)
        var all: [String: [AppRoute]] = ["PhTeam": NIBar.used == .agent ? [] : [.team(.list)], "PhNewMsg": [.team(.list), .team(.new)], "PhNewChan": [.team(.list)], "PhTeamNone": [.team(.list)],
            "PhUnread": [.team(.unread)], "PhThreads": [.team(.threads)], "PhDmTheo": [.team(.channel(id: toTheo, focus: nil))], "PhDmMe": [.team(.channel(id: toMe, focus: nil))],
            "PhChanInfo": [channel, .team(.about(channelId: deliveries))], "PhChanEdit": [channel, .team(.about(channelId: deliveries))], "PhBell": [channel, .team(.about(channelId: deliveries))],
            "PhChanFiles": [.team(.files(channelId: deliveries))], "PhMate": [.team(.person(memberId: theo))], "PhTeamPhoto": [.team(.file(photo, line: "Theo sent it on Monday"))],
            "PhThread": [.team(.thread(channelId: deliveries, rootId: "e1000000-0000-4000-8000-000000000004", focus: nil))],
            "PhTeamFrom": [.team(.channel(id: deliveries, focus: "e1000000-0000-4000-8000-000000000042"))],
            "PhChanNew": [.team(.channel(id: easter, focus: nil))], "PhChanOld": [.team(.channel(id: christmas, focus: nil))]]
        for id in ["PhTeamChat", "PhTeamType", "PhMention", "PhMsgHold", "PhMsgMine", "PhReact", "PhMsgDelete", "PhEditMsg", "PhTeamAdd", "PhTeamFiles", "PhNotSent"] { all[id] = [channel] }
        for id in ["PhTeamSearch", "PhTeamFound", "PhTeamWho", "PhTeamNoHit", "PhTsFrom", "PhTsIn", "PhTsWhen"] { all[id] = [search] }
        return all
    }()
}
#endif
