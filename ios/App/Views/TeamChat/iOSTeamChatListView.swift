//
//  iOSTeamChatListView.swift
//  Native Intelligence
//
//  Team chat's list: the channels and people, unread first, each with its last
//  words. A long press sets how loud one is. The pencil starts a message or
//  makes a channel.
//

import SwiftUI

struct iOSTeamChatListView: View {
    @ObservedObject var store: TeamChatStore
    @ObservedObject private var latest = TeamChatLatest.shared
    @State private var adding: TeamChatNewSheet.Step?
    @State private var bell: TeamChatChannel?
    @State private var showsClosed = false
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

    var body: some View {
        NIPage("Team chat", leading: place ? .menu : .back, ask: NIAsk(placeholder: "Tell someone", context: context), tabs: place, refresh: { await load() }) {
            NIRoundButton(icon: "square-pen", label: "New message") { adding = .who }
        } content: {
            if !store.hasLoaded {
                if let problem = store.errorMessage { NILoadFailed(message: problem) { Task { await load() } } }
                else { ProgressView().tint(NI.quiet).frame(maxWidth: .infinity).padding(.top, 40) }
            } else if store.channels.isEmpty {
                none
            }
            if !channels.isEmpty {
                NIListHead("Channels").firstOnPage()
                ForEach(channels) { row($0) }
            }
            if !dms.isEmpty {
                NIListHead("People").firstOnPage(channels.isEmpty)
                ForEach(dms) { row($0) }
            }
            if !latest.closed.isEmpty {
                Button { showsClosed.toggle() } label: {
                    Text("Closed channels").ni(.sub).foregroundStyle(NI.quiet).frame(maxWidth: .infinity, minHeight: 48, alignment: .leading).contentShape(Rectangle())
                }
                .buttonStyle(.niPress)
                .padding(.top, 8)
                .accessibilityValue(showsClosed ? "Shown" : "Hidden")
                if showsClosed { ForEach(latest.closed) { row($0) } }
            }
        }
        .task {
            guard !store.isFixture else { return }
            await load()
            // The moment notifications mean something: the first time team chat opens.
            await PushNotificationService.shared.askIfUndecided()
        }
        // New words anywhere: the lines under the names follow.
        .task(id: store.channels.map(\.lastMessageAt)) { if store.hasLoaded { await latest.refresh(store) } }
        .sheet(item: $adding) { step in
            TeamChatNewSheet(step: step, store: store) { AppRouter.shared.open(.team(.channel(id: $0, focus: nil))) }
        }
        .sheet(item: $bell) { TeamChatBellSheet(channel: $0, store: store) }
        #if DEBUG
        .task {
            switch PreviewServer.value("-previewPage") {
            case "PhNewMsg": adding = .who
            case "PhNewChan": adding = .channel
            default: break
            }
        }
        #endif
    }

    private func load() async {
        await store.refresh()
        await latest.refresh(store)
    }

    private var none: some View {
        VStack(spacing: 5) {
            Text("No messages yet").ni(.title)
            Text("Write to someone, or make a channel for everyone here. Say @\(store.agentName) in one, and \(store.agentName) answers there.")
                .ni(.sub).foregroundStyle(NI.quiet).frame(maxWidth: 300)
            Button { adding = .channel } label: {
                HStack(spacing: 8) { NIIcon("plus", size: 18); Text("Make a channel").font(.ni(16, .medium)) }
                    .foregroundStyle(NI.foreground)
                    .padding(.horizontal, 20).frame(height: 48).background(NI.tintHover, in: Capsule())
            }
            .buttonStyle(.niPress)
            .padding(.top, 17)
        }
        .foregroundStyle(NI.foreground)
        .multilineTextAlignment(.center)
        .frame(maxWidth: .infinity)
        .padding(.top, 170)
    }

    private func row(_ c: TeamChatChannel) -> some View {
        Button { AppRouter.shared.open(.team(.channel(id: c.id, focus: nil))) } label: { TeamChatChannelRow(channel: c, store: store, latest: latest) }
            .buttonStyle(.niPress)
            .contextMenu { if c.archivedAt == nil { Button("When to hear about it") { bell = c } } }
    }

    private var context: String {
        "The person is on the Team chat page and wants to tell a teammate something. Channels: \(channels.prefix(20).map { "\(store.name(of: $0)) (id \($0.id))" }.joined(separator: ", ")). People: \(store.memberList.prefix(30).map(\.name).joined(separator: ", "))."
    }
}

private struct TeamChatChannelRow: View {
    let channel: TeamChatChannel
    let store: TeamChatStore
    let latest: TeamChatLatest

    private var people: [String] { (latest.inCall[channel.id] ?? []).map { $0 == store.me ? "You" : store.members[$0]?.name.split(separator: " ").first.map(String.init) ?? "Someone" } }

    private var detail: Text? {
        if let first = people.first {
            let who = people.count == 1 ? (first == "You" ? "You are" : "\(first) is") : people.count == 2 ? "\(people[0]) and \(people[1]) are" : "\(people.count) people are"
            return Text("\(who) in a call").foregroundStyle(NI.Ink.green)
        }
        if let last = latest.messages[channel.id] {
            return Text(TeamChatLatest.line(last, names: store.members.mapValues(\.name), me: store.me, dm: channel.kind == .dm))
        }
        return channel.topic.flatMap { $0.isEmpty ? nil : Text($0) }
    }

    /// The count is for VoiceOver: on screen a dot says it.
    private var unread: String {
        switch TeamChatUnread.rowBadge(channel) {
        case .none: channel.notify == .muted ? "Muted" : ""
        case .unread(let n): "\(n) unread"
        case .mentions(let n): "\(n) mentioning you"
        }
    }

    var body: some View {
        NIRow(title: store.name(of: channel), detail: detail, isNew: TeamChatUnread.rowBadge(channel) != .none, lead: {
            if channel.kind == .dm { TeamChatAvatar(member: channel.dmMemberId.flatMap { store.members[$0] }, size: 40) }
            else { NIIcon("hash", size: 22).foregroundStyle(NI.quiet) }
        }) {
            Text(people.isEmpty ? TeamChatFormat.listTime(channel.lastMessageAt) : "Now")
        }
        .lineLimit(1)
        .accessibilityValue(unread)
    }
}
