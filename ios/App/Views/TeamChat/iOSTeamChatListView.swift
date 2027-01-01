//
//  iOSTeamChatListView.swift
//  Native Intelligence
//
//  Team chat's first page: the space and the person's picture, search, what
//  is new in three cards, a call that is going, then channels and direct
//  messages in two sections that fold. What is unread is heavier, with its
//  number. The round button writes a new message.
//

import SwiftUI

struct iOSTeamChatListView: View {
    @ObservedObject var store: TeamChatStore
    @ObservedObject private var latest = TeamChatLatest.shared
    @ObservedObject private var calls = TeamCallCenter.shared
    @ObservedObject private var recording = iOSRecordingService.shared
    @ObservedObject private var workspace = WorkspaceService.shared
    @ObservedObject private var incoming = Incoming.shared
    @ObservedObject private var needs = NeedsYou.shared
    @AppStorage("ni.teamchat.folded") private var folded = ""
    @State private var making = false
    @State private var choosingSpace = false
    @State private var bell: TeamChatChannel?
    @State private var showsClosed = false
    /// The call whose green bar was put away.
    @State private var putAway: String?
    /// Counts what is heard about calls, so who is in them is read again.
    @State private var callNews = 0
    /// One of the bar's places, or a page over another.
    private let place: Bool

    @MainActor init(store: TeamChatStore? = nil, place: Bool = false) {
        self.place = place
        #if DEBUG
        if PreviewServer.on { TeamChatFixture.fillShop() }
        #endif
        self.store = store ?? .shared
    }

    private var channels: [TeamChatChannel] { store.channels.filter { $0.kind == .channel } }
    private var dms: [TeamChatChannel] { store.channels.filter { $0.kind == .dm } }

    /// A call going on somewhere the person isn't in, until its bar is put away.
    private var calling: (channel: TeamChatChannel, call: String)? {
        guard calls.session == nil else { return nil }
        for c in store.channels {
            guard let call = latest.calls[c.id], call != putAway, let here = latest.inCall[c.id], !here.contains(store.me ?? "") else { continue }
            return (c, call)
        }
        return nil
    }

    var body: some View {
        NIPageFrame(leading: place ? .menu : .back, tabs: place) {
            Button { choosingSpace = true } label: {
                HStack(spacing: 5) {
                    Text(TeamChatSpace.name).font(.ni(19, .semibold)).tracking(-0.23).lineLimit(1)
                    NIIcon("chevron-down", size: 16)
                }
                .foregroundStyle(NI.foreground).frame(minHeight: 44).contentShape(Rectangle())
            }
            .buttonStyle(.niPress)
            .accessibilityHint("Changes the space")
            .teamHeader()
        } trailing: {
            Button { AppRouter.shared.open(.settings(.main)) } label: {
                Text(NIAvatar.letters(SupabaseManager.shared.personName)).font(.custom("NIInter-SemiBold", fixedSize: 14))
                    .foregroundStyle(NI.foreground).frame(width: 44, height: 44).niRaised(Circle())
            }
            .buttonStyle(.niPress)
            .accessibilityLabel("You and your settings")
        } content: {
            ScrollView {
                VStack(alignment: .leading, spacing: 0) { page }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 20).padding(.top, 2)
                    // The last row can be scrolled out from under the round button.
                    .padding(.bottom, 84)
            }
            .scrollIndicators(.hidden)
            .refreshable { await load() }
            .overlay(alignment: .bottomTrailing) {
                NIRoundButton(icon: "square-pen", label: "New message", size: 58, fill: NI.primary, ink: NI.onPrimary) { TeamChatGo.open(.new) }
                    .padding(.trailing, 18).padding(.bottom, 4)
            }
            .safeAreaInset(edge: .bottom, spacing: 0) {
                // The bar has these of its own.
                if !place, calls.session != nil || recording.hasActiveSession {
                    VStack(spacing: 10) {
                        iOSTeamCallBar()
                        if recording.hasActiveSession { RecordingBar() }
                    }
                    .padding(.horizontal, 14).padding(.vertical, 8)
                }
            }
        }
        .task {
            await incoming.load()
            guard !store.isFixture else { return }
            await load()
            // The moment notifications mean something: the first time team chat opens.
            await PushNotificationService.shared.askIfUndecided()
        }
        .task(id: store.channels.map(\.lastMessageAt)) { if store.hasLoaded { await latest.refresh(store) } }
        .onReceive(store.events) { event in
            switch event { case .call, .callParticipant: callNews += 1; default: break }
        }
        .task(id: callNews) {
            guard callNews > 0, (try? await Task.sleep(for: .milliseconds(400))) != nil else { return }
            await latest.refresh(store)
        }
        .sheet(isPresented: $making) { TeamChatNewChannelSheet(store: store) { TeamChatGo.open(.channel(id: $0, focus: nil)) } }
        .sheet(isPresented: $choosingSpace) { SpacesSheet() }
        .sheet(item: $bell) { TeamChatBellSheet(channel: $0, store: store) }
        #if DEBUG
        .task { if PreviewServer.value("-previewPage") == "PhNewChan" { making = true } }
        #endif
    }

    private func load() async {
        await store.refresh()
        await latest.refresh(store)
        await incoming.load()
    }

    // MARK: - The page

    @ViewBuilder private var page: some View {
        Button { TeamChatGo.open(.search(TeamChatNarrow())) } label: {
            HStack(spacing: 10) {
                NIIcon("search", size: 20)
                Text("Search messages and people").ni(.body).lineLimit(1)
                Spacer(minLength: 0)
            }
            .foregroundStyle(NI.quiet)
            .padding(.horizontal, 16).frame(minHeight: 46)
            .background(NI.muted, in: RoundedRectangle(cornerRadius: 23, style: .continuous))
        }
        .buttonStyle(.niPress)

        if !store.hasLoaded {
            if let problem = store.errorMessage { NILoadFailed(message: problem) { Task { await load() } } }
            else { ProgressView().tint(NI.quiet).frame(maxWidth: .infinity).padding(.top, 40) }
        } else if store.channels.isEmpty {
            none
        } else {
            cards
            if let calling { callBar(calling.channel, calling.call) }
            section(.channels, "Channels", channels) {
                extra("plus", "Make a channel") { making = true }
                if !latest.closed.isEmpty {
                    extra("archive", "Closed channels") { withAnimation(.easeOut(duration: 0.2)) { showsClosed.toggle() } }
                        .accessibilityValue(showsClosed ? "Shown" : "Hidden")
                    if showsClosed { ForEach(latest.closed) { row($0) } }
                }
            }
            section(.people, "Direct messages", dms) {
                if dms.isEmpty { extra("plus", "Write to someone") { TeamChatGo.open(.new) } }
            }
        }
    }

    private var cards: some View {
        let unread = TeamChatList.unread(store.channels)
        let threads = TeamChatList.threads(store.threads, in: store.channels).count
        let mentions = incoming.items(.mentions, needs: needs).count
        return HStack(spacing: 10) {
            card("inbox", "Unread", unread, "new") { .unread }
            card("messages-square", "Threads", threads, "new") { .threads }
            card("at-sign", "Mentions", mentions, "waiting") { .mentions }
        }
        .fixedSize(horizontal: false, vertical: true)
        .padding(.top, 14)
    }

    private func card(_ icon: String, _ title: String, _ count: Int, _ word: String, _ route: @escaping () -> TeamChatRoute) -> some View {
        Button { TeamChatGo.open(route()) } label: {
            VStack(alignment: .leading, spacing: 0) {
                NIIcon(icon, size: 21).padding(.bottom, 8)
                Text(title).font(.ni(15, .semibold)).lineLimit(1).minimumScaleFactor(0.7)
                Text(count == 0 ? "Nothing \(word)" : "\(count) \(word)").ni(.caption).foregroundStyle(NI.quiet).lineLimit(1).minimumScaleFactor(0.7)
            }
            .foregroundStyle(NI.foreground)
            .padding(.horizontal, 14).padding(.top, 12).padding(.bottom, 11)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .niRaised(RoundedRectangle(cornerRadius: 20, style: .continuous))
        }
        .buttonStyle(.niPress)
        .accessibilityElement(children: .combine)
    }

    private func callBar(_ c: TeamChatChannel, _ call: String) -> some View {
        HStack(spacing: 0) {
            Button {
                Task { await calls.call(channelId: c.id, callId: call, kind: c.kind, label: store.title(of: c)) }
            } label: {
                HStack(spacing: 13) {
                    NIIcon("phone", size: 20).foregroundStyle(NI.Ink.green)
                    VStack(alignment: .leading, spacing: 0) {
                        Text(store.heading(of: c)).font(.ni(15, .semibold)).foregroundStyle(NI.Ink.green).lineLimit(1)
                        Text("Press to join the call").ni(.caption).foregroundStyle(NI.quiet)
                    }
                    Spacer(minLength: 0)
                }
                .padding(.vertical, 10).padding(.leading, 16).contentShape(Rectangle())
            }
            .buttonStyle(.niPress)
            .accessibilityElement(children: .combine)
            NIRoundButton(icon: "x", label: "Put this away", floating: false, ink: NI.Ink.green) { withAnimation(.easeOut(duration: 0.2)) { putAway = call } }
        }
        .padding(.trailing, 6)
        .background(NI.Ink.green.opacity(0.12), in: RoundedRectangle(cornerRadius: 20, style: .continuous))
        .padding(.top, 12)
    }

    @ViewBuilder
    private func section(_ which: TeamChatList.Section, _ title: String, _ all: [TeamChatChannel], @ViewBuilder more: () -> some View) -> some View {
        let shut = TeamChatList.folded(folded).contains(which)
        NI.line.frame(height: 1).padding(.top, 16).padding(.bottom, 8)
        Button { withAnimation(.easeOut(duration: 0.2)) { folded = TeamChatList.toggling(which, in: folded) } } label: {
            HStack {
                Text(title).ni(.head)
                Spacer(minLength: 0)
                NIIcon("chevron-down", size: 20).rotationEffect(.degrees(shut ? -90 : 0))
            }
            .foregroundStyle(NI.foreground).frame(minHeight: 44).contentShape(Rectangle())
        }
        .buttonStyle(.niPress)
        .accessibilityAddTraits(.isHeader)
        .accessibilityValue(shut ? "Folded" : "Open")
        ForEach(TeamChatList.visible(all, folded: shut)) { row($0) }
        if !shut { more() }
    }

    private func row(_ c: TeamChatChannel) -> some View {
        Button { TeamChatGo.open(.channel(id: c.id, focus: nil)) } label: { TeamChatListRow(channel: c, store: store, here: latest.inCall[c.id] ?? []) }
            .buttonStyle(.niPress)
            .contextMenu { if c.archivedAt == nil { Button("When to hear about it") { bell = c } } }
    }

    private func extra(_ icon: String, _ title: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 12) {
                NIIcon(icon, size: 20).frame(width: 28)
                Text(title).font(.ni(17)).lineLimit(1)
                Spacer(minLength: 0)
            }
            .foregroundStyle(NI.quiet).frame(minHeight: 46).contentShape(Rectangle())
        }
        .buttonStyle(.niPress)
    }

    private var none: some View {
        TeamChatNothing(title: "No messages yet", detail: "Write to someone, or make a channel for everyone here. \(store.agentName) answers when you write @\(store.agentName).",
                        button: "Make a channel") { making = true }
    }
}

/// One channel or person: heavier while something there is unread.
private struct TeamChatListRow: View {
    let channel: TeamChatChannel
    @ObservedObject var store: TeamChatStore
    /// Who is in a call there.
    let here: [String]

    private var count: Int { TeamChatList.count(channel) }
    private var isMe: Bool { channel.dmMemberId != nil && channel.dmMemberId == store.me }
    private var name: String { isMe ? store.members[channel.dmMemberId ?? ""]?.name ?? "You" : store.name(of: channel) }

    private var said: String {
        var all: [String] = []
        switch TeamChatUnread.rowBadge(channel) {
        case .none: break
        case .unread(let n): all.append("\(n) unread")
        case .mentions(let n): all.append("\(n) mentioning you")
        }
        if channel.notify == .muted, channel.archivedAt == nil { all.append("Muted") }
        if !here.isEmpty { all.append("\(here.count) in a call") }
        return all.joined(separator: ", ")
    }

    var body: some View {
        HStack(spacing: 12) {
            Group {
                if channel.kind == .dm { TeamChatAvatar(member: channel.dmMemberId.flatMap { store.members[$0] }, size: 28) }
                else { NIIcon("hash", size: 20).foregroundStyle(count > 0 ? NI.foreground : NI.quiet) }
            }
            .frame(width: 28)
            HStack(spacing: 5) {
                Text(name).font(.ni(17, count > 0 ? .semibold : .regular)).foregroundStyle(NI.foreground.opacity(count > 0 ? 1 : 0.82)).lineLimit(1)
                if isMe { Text("you").font(.ni(17)).foregroundStyle(NI.quiet) }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            HStack(spacing: 8) {
                if !here.isEmpty {
                    HStack(spacing: 5) { NIIcon("phone", size: 14); Text("\(here.count)").font(.ni(13, .semibold)) }
                        .foregroundStyle(NI.Ink.green)
                        .padding(.horizontal, 9).frame(minHeight: 24)
                        .background(NI.Ink.green.opacity(0.14), in: Capsule())
                    TeamChatFaces(ids: here, store: store)
                }
                if channel.notify == .muted, channel.archivedAt == nil { NIIcon("bell-off", size: 16).foregroundStyle(NI.quiet) }
                if count > 0 {
                    Text(count > 99 ? "99+" : "\(count)").font(.ni(13, .semibold)).foregroundStyle(.white)
                        .padding(.horizontal, 7).frame(minWidth: 22, minHeight: 22).background(NI.agent, in: Capsule())
                }
            }
        }
        .frame(minHeight: 46)
        .contentShape(Rectangle())
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(isMe ? "\(name), you" : name)
        .accessibilityValue(said)
    }
}
