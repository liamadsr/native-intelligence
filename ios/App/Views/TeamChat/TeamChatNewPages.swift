//
//  TeamChatNewPages.swift
//  Native Intelligence
//
//  What the three cards on team chat's first page open: everything unread by
//  channel, the threads with something new, and what mentions the person.
//

import SwiftUI

/// Every new message, by channel. Marking one as read takes it off here and on the list.
struct TeamChatUnreadPage: View {
    @ObservedObject private var store = TeamChatStore.shown

    var body: some View {
        let all = store.channels.filter { TeamChatList.count($0) > 0 }
        let new = all.filter { $0.kind == .channel } + all.filter { $0.kind == .dm }
        NIPage("Unread", refresh: { await store.refresh() }) {
            if new.isEmpty {
                TeamChatNothing(title: "You’re caught up", detail: "New messages from channels and people land here.")
            }
            ForEach(new) { channel in
                if channel.id != new.first?.id { NI.line.frame(height: 1).padding(.vertical, 10) }
                TeamChatUnreadSection(channel: channel, store: store)
            }
        }
    }
}

private struct TeamChatUnreadSection: View {
    let channel: TeamChatChannel
    @ObservedObject var store: TeamChatStore
    @StateObject private var model: TeamChatConversationModel
    @Environment(\.dynamicTypeSize) private var type

    init(channel: TeamChatChannel, store: TeamChatStore) {
        self.channel = channel
        self.store = store
        _model = StateObject(wrappedValue: {
            #if DEBUG
            if PreviewServer.on { return TeamChatFixture.shop(channel: channel.id, focus: nil) }
            #endif
            return TeamChatConversationModel(channelId: channel.id, store: store)
        }())
    }

    var body: some View {
        let count = TeamChatList.count(channel)
        // With large text the button goes under the name.
        let head = type.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 0)) : AnyLayout(HStackLayout(spacing: 8))
        head {
            Button { TeamChatGo.open(.channel(id: channel.id, focus: nil)) } label: {
                HStack(spacing: 9) {
                    if channel.kind == .dm { TeamChatAvatar(member: channel.dmMemberId.flatMap { store.members[$0] }, size: 24) }
                    else { NIIcon("hash", size: 20).foregroundStyle(NI.quiet) }
                    Text(store.name(of: channel)).font(.ni(16, .semibold)).lineLimit(1)
                    Text("\(count) new").font(.ni(14)).foregroundStyle(NI.quiet).fixedSize()
                    Spacer(minLength: 0)
                }
                .foregroundStyle(NI.foreground).frame(minHeight: 44).contentShape(Rectangle())
            }
            .buttonStyle(.niPress)
            .accessibilityHint("Opens it")
            Button("Mark as read") { withAnimation(.easeOut(duration: 0.2)) { store.markRead(channelId: channel.id) } }
                .buttonStyle(.niSmall()).fixedSize()
                .frame(minHeight: 44).contentShape(Rectangle())
                .accessibilityLabel("Mark \(store.name(of: channel)) as read")
        }
        .accessibilityElement(children: .contain)
        VStack(alignment: .leading, spacing: 0) {
            if model.hasLoaded {
                let new = TeamChatNew.messages(model.state.rows, of: channel, me: store.me)
                if new.more > 0 {
                    Button(new.more == 1 ? "1 more before these" : "\(new.more) more before these") { TeamChatGo.open(.channel(id: channel.id, focus: nil)) }
                        .font(.ni(14, .semibold)).foregroundStyle(NI.selectedInk).buttonStyle(.niPress)
                        .frame(minHeight: 44).padding(.leading, 70)
                }
                ForEach(new.shown) { m in
                    iOSTeamChatMessageRow(shown: TeamChatShownMessage(message: m, isSending: false, failed: false), continues: false, model: model,
                                          summary: model.state.threads[m.id]) { TeamChatGo.open(.thread(channelId: channel.id, rootId: $0.id, focus: nil)) }
                }
            } else if let problem = model.errorMessage {
                NILoadFailed(message: problem) { Task { await model.load() } }.padding(.horizontal, 20)
            } else {
                ProgressView().tint(NI.quiet).frame(maxWidth: .infinity).padding(.vertical, 20)
            }
        }
        .padding(.horizontal, -20)
        // One more there: read them again.
        .task(id: count) { await model.load() }
    }
}

/// The threads with something new since the person looked.
struct TeamChatThreadsPage: View {
    @ObservedObject private var store = TeamChatStore.shown

    var body: some View {
        let new = TeamChatList.threads(store.threads, in: store.channels)
        NIPage("Threads", refresh: { await store.refresh() }) {
            if new.isEmpty {
                TeamChatNothing(title: "Nothing new", detail: "New replies in threads you’re part of land here.")
            } else {
                TeamChatNewLine()
            }
            ForEach(new, id: \.rootId) { TeamChatThreadCard(thread: $0, store: store) }
        }
    }
}

private struct TeamChatThreadCard: View {
    let thread: TeamChatThreadUnread
    @ObservedObject var store: TeamChatStore
    @StateObject private var model: TeamChatConversationModel

    init(thread: TeamChatThreadUnread, store: TeamChatStore) {
        self.thread = thread
        self.store = store
        _model = StateObject(wrappedValue: {
            #if DEBUG
            if PreviewServer.on { return TeamChatFixture.shopThread() }
            #endif
            return TeamChatConversationModel(channelId: thread.channelId, threadRootId: thread.rootId, store: store)
        }())
    }

    private func open() { TeamChatGo.open(.thread(channelId: thread.channelId, rootId: thread.rootId, focus: nil)) }

    private func row(_ m: TeamChatMessage) -> some View {
        iOSTeamChatMessageRow(shown: TeamChatShownMessage(message: m, isSending: false, failed: false), continues: false, model: model, showsThreadActions: false)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if let channel = store.channel(thread.channelId) {
                Button(action: open) {
                    HStack(spacing: 9) {
                        if channel.kind == .dm { TeamChatAvatar(member: channel.dmMemberId.flatMap { store.members[$0] }, size: 24) }
                        else { NIIcon("hash", size: 20).foregroundStyle(NI.quiet) }
                        Text(store.name(of: channel)).font(.ni(16, .semibold)).foregroundStyle(NI.foreground).lineLimit(1)
                        Spacer(minLength: 0)
                    }
                    .frame(minHeight: 44).contentShape(Rectangle())
                }
                .buttonStyle(.niPress)
                .accessibilityHint("Opens the thread")
                .padding(.horizontal, 16)
            }
            if model.hasLoaded {
                let replies = TeamChatNew.replies(model.state.rows, unread: thread.unread)
                VStack(alignment: .leading, spacing: 0) {
                    if let root = model.state.root { row(root) }
                    if replies.hidden > 0 {
                        Button(replies.hidden == 1 ? "1 more reply" : "\(replies.hidden) more replies", action: open)
                            .font(.ni(14, .semibold)).foregroundStyle(NI.selectedInk).buttonStyle(.niPress)
                            .frame(minHeight: 44).padding(.leading, 70)
                    }
                    ForEach(replies.shown) { row($0) }
                }
                .padding(.horizontal, -4)
            } else if let problem = model.errorMessage {
                NILoadFailed(message: problem) { Task { await model.load() } }.padding(.horizontal, 16)
            } else {
                ProgressView().tint(NI.quiet).frame(maxWidth: .infinity).padding(.vertical, 24)
            }
            Button(action: open) {
                Text("Reply").font(.ni(15)).foregroundStyle(NI.quiet)
                    .padding(.horizontal, 16).frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                    .background(NI.muted, in: Capsule())
            }
            .buttonStyle(.niPress)
            .padding(.horizontal, 16).padding(.top, 8)
        }
        .padding(.top, 14).padding(.bottom, 16)
        .niRaised(RoundedRectangle(cornerRadius: 24, style: .continuous))
        .padding(.top, 10)
        .task(id: thread.unread) { await model.load() }
    }
}

/// What mentions the person, from what came in.
struct TeamChatMentionsPage: View {
    @ObservedObject private var incoming = Incoming.shared
    @ObservedObject private var needs = NeedsYou.shared

    var body: some View {
        let items = incoming.items(.mentions, needs: needs)
        NIPage("Mentions", refresh: { await incoming.load() }) {
            if !incoming.loaded { CRMFirstRead(problem: incoming.problem) { await incoming.load() } }
            else if items.isEmpty { TeamChatNothing(title: "Nothing waiting", detail: "When someone writes @ and your name, it lands here.") }
            LazyVStack(spacing: 0) { ForEach(items) { IncomingRow(item: $0, checks: true) } }
        }
        .task { await incoming.load() }
    }
}
