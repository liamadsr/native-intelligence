//
//  iOSTeamChatConversationView.swift
//  Native Intelligence
//
//  A channel or a DM: its messages (older ones load as you scroll up), live,
//  read while on screen; opened at a message from a push, scrolled there and
//  lit for a moment. Its name is at the left: pressed, it opens the page about
//  the channel or the person.
//
//  The thread view is the same list for one thread: its root on top, then
//  its replies, and a box that replies there.
//

import SwiftUI

struct iOSTeamChatConversationView: View {
    @StateObject private var model: TeamChatConversationModel
    @ObservedObject private var store: TeamChatStore
    @ObservedObject private var latest = TeamChatLatest.shared
    @ObservedObject private var calls = TeamCallCenter.shared

    init(channelId: String, focus: String? = nil, store: TeamChatStore? = nil) {
        let store = store ?? .shared
        _model = StateObject(wrappedValue: {
            #if DEBUG
            if PreviewServer.on { return TeamChatFixture.shop(channel: channelId, focus: focus) }
            #endif
            return TeamChatConversationModel(channelId: channelId, focusMessageId: focus, store: store)
        }())
        self.store = store
    }

    #if DEBUG
    /// The DEBUG preview's: a model already filled.
    init(model: TeamChatConversationModel) {
        _model = StateObject(wrappedValue: model)
        store = model.store
    }
    #endif

    /// A closed channel is not in the store's list, which only has the open ones.
    private var closed: TeamChatChannel? { latest.closed.first { $0.id == model.channelId } }
    private var channel: TeamChatChannel? { store.channel(model.channelId) ?? closed }
    private var isClosed: Bool { channel?.archivedAt != nil }
    private var name: String { channel.map(store.name(of:)) ?? "" }

    private var canCall: Bool {
        #if DEBUG
        if PreviewServer.on { return true }
        #endif
        return calls.available
    }

    /// A note to self: nobody to call, and no page about them.
    private var isMine: Bool { channel?.kind == .dm && channel?.dmMemberId == store.me }
    private var showsCall: Bool { canCall && !isClosed && !isMine && channel != nil }

    private var title: String {
        guard let channel else { return "" }
        return isMine ? store.members[channel.dmMemberId ?? ""]?.name ?? "You" : store.heading(of: channel)
    }
    private var line: String? {
        guard let channel else { return nil }
        if isClosed { return "Closed" }
        if isMine { return "Only you can read this" }
        if channel.kind == .dm { return "Direct message" }
        return TeamChatPeople.line(TeamChatPeople.readers(of: channel, members: store.memberList, teams: latest.teams)?.count, agent: store.agentName)
    }
    private var about: (() -> Void)? {
        guard let channel, !isClosed, !isMine else { return nil }
        if channel.kind == .channel { return { TeamChatGo.open(.about(channelId: channel.id)) } }
        return channel.dmMemberId.map { id in { TeamChatGo.open(.person(memberId: id)) } }
    }

    var body: some View {
        NIPageFrame(leading: .back) {
            TeamChatPill(title: title, detail: line, open: about).opacity(channel == nil ? 0 : 1).teamHeader(full: !showsCall)
        } trailing: {
            if let channel, showsCall {
                NIRoundButton(icon: "phone", label: calls.session?.channelId == channel.id.lowercased() ? "Open the call" : "Call \(name)") {
                    Task { await calls.call(channelId: channel.id, kind: channel.kind, label: store.title(of: channel)) }
                }
            }
        } content: {
            TeamChatMessageList(model: model, closed: isClosed, header: { EmptyView() }) { message in
                AppRouter.shared.open(.team(.thread(channelId: model.channelId, rootId: message.id, focus: nil)))
            }
            .safeAreaInset(edge: .bottom, spacing: 0) {
                VStack(spacing: 0) {
                    if model.state.hasNewer {
                        Button { Task { await model.jumpToNewest() } } label: {
                            HStack(spacing: 7) { NIIcon("arrow-down", size: 16); Text("Newest messages").font(.ni(14, .semibold)) }
                                .foregroundStyle(NI.foreground)
                                .padding(.leading, 13).padding(.trailing, 16)
                                .frame(height: 38)
                                .niRaised(Capsule())
                                .padding(.vertical, 3)
                        }
                        .buttonStyle(.niPress)
                    }
                    if isClosed {
                        Text("This channel is closed. You can still read it.").ni(.small).foregroundStyle(NI.quiet)
                            .frame(maxWidth: .infinity).padding(.vertical, 14).background(NI.background)
                    } else {
                        iOSTeamChatComposer(model: model, placeholder: isMine ? "Message yourself" : "Message \(channel?.kind == .dm ? TeamChatPeople.first(name) : name)",
                                            context: "The person is in team chat, in \(channel?.kind == .dm ? "their messages with" : "the channel") \(name) (channel id \(model.channelId)).")
                    }
                }
            }
        }
        // A closed channel, or who a team's channel is for.
        .task { if channel == nil || channel?.teamId != nil { await latest.refresh(store) } }
    }
}

struct iOSTeamChatThreadView: View {
    @StateObject private var model: TeamChatConversationModel
    @ObservedObject private var store: TeamChatStore
    @ObservedObject private var latest = TeamChatLatest.shared

    init(channelId: String, rootId: String, focus: String? = nil, store: TeamChatStore? = nil) {
        let store = store ?? .shared
        _model = StateObject(wrappedValue: {
            #if DEBUG
            if PreviewServer.on { return TeamChatFixture.shopThread() }
            #endif
            return TeamChatConversationModel(channelId: channelId, threadRootId: rootId, focusMessageId: focus, store: store)
        }())
        self.store = store
    }

    #if DEBUG
    init(model: TeamChatConversationModel) {
        _model = StateObject(wrappedValue: model)
        store = model.store
    }
    #endif

    private var channel: TeamChatChannel? { store.channel(model.channelId) ?? latest.closed.first { $0.id == model.channelId } }
    private var isClosed: Bool { channel?.archivedAt != nil }

    var body: some View {
        NIPageFrame(leading: .back) {
            TeamChatPill(title: "Thread", detail: channel.map(store.heading(of:))) { TeamChatGo.channel(model.channelId) }.teamHeader(full: true)
        } trailing: { EmptyView() } content: {
            TeamChatMessageList(model: model, closed: isClosed, header: { root }, openThread: nil)
                .safeAreaInset(edge: .bottom, spacing: 0) {
                    if !isClosed {
                        iOSTeamChatComposer(model: model, placeholder: "Reply",
                                            context: "The person is in team chat, in a thread in \(channel.map(store.name(of:)) ?? "a channel") (channel id \(model.channelId), thread \(model.threadRootId ?? "")). It began with: \(model.state.root?.body.prefix(300) ?? "")")
                    }
                }
        }
    }

    @ViewBuilder private var root: some View {
        if let root = model.state.root {
            iOSTeamChatMessageRow(shown: TeamChatShownMessage(message: root, isSending: false, failed: false),
                                  continues: false, model: model, closed: isClosed, openThread: nil, showsThreadActions: false)
            let n = model.state.rows.count
            HStack(spacing: 12) {
                Text(n == 1 ? "1 reply" : "\(n) replies").ni(.caption).foregroundStyle(NI.quiet)
                NI.line.frame(height: 1)
            }
            .padding(.horizontal, 20)
            .padding(.vertical, 8)
        }
    }
}

/// The scrolling list both share: day dividers, runs of one author, older pages on the way up,
/// the newest at the bottom, a focused message scrolled to.
struct TeamChatMessageList<Header: View>: View {
    @ObservedObject var model: TeamChatConversationModel
    var closed = false
    @ViewBuilder var header: () -> Header
    var openThread: ((TeamChatMessage) -> Void)?

    @State private var highlighted: String?
    @State private var scrolledToFocus = false
    @State private var overflows = false

    private var shown: [TeamChatShownMessage] {
        #if DEBUG
        if PreviewServer.value("-previewPage") == "PhNotSent" {
            return model.shown.map { $0.isSending ? TeamChatShownMessage(message: $0.message, isSending: false, failed: true) : $0 }
        }
        #endif
        return model.shown
    }

    var body: some View {
        let items = shown
        ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 0) {
                    header()
                    if model.threadRootId == nil {
                        if model.state.hasOlder && model.hasLoaded {
                            ProgressView().tint(NI.quiet)
                                .frame(maxWidth: .infinity)
                                .padding(.vertical, 12)
                                .onAppear { Task { await model.loadOlder() } }
                        } else if model.hasLoaded, items.isEmpty {
                            beginning
                        }
                    }
                    ForEach(Array(items.enumerated()), id: \.element.id) { index, item in
                        // A thread's first reply follows its root: no day between them when it is the same one.
                        let previous = index > 0 ? items[index - 1].message : nil
                        let before = previous ?? model.state.root
                        if before == nil || !TeamChatFormat.sameDay(before!.createdAt, item.message.createdAt) {
                            dayDivider(item.message.createdAt)
                        }
                        let isNew = item.message.id == model.newFrom
                        if isNew { TeamChatNewLine().padding(.horizontal, 20) }
                        iOSTeamChatMessageRow(
                            shown: item,
                            continues: !isNew && TeamChatTimeline.continues(previous, item.message) && !(previous.map { !TeamChatFormat.sameDay($0.createdAt, item.message.createdAt) } ?? false),
                            model: model,
                            closed: closed,
                            highlighted: highlighted == item.message.id || model.editing?.id == item.message.id,
                            summary: model.state.threads[item.message.id],
                            openThread: openThread
                        )
                        .id(item.id)
                    }
                    Color.clear.frame(height: 8).id("bottom")
                }
            }
            .scrollDismissesKeyboard(.interactively)
            .scrollIndicators(.hidden)
            .onScrollGeometryChange(for: Bool.self) { $0.contentSize.height > $0.containerSize.height } action: { overflows = $1 }
            .defaultScrollAnchor(.bottom)
            // A few messages stand at the top, under the day.
            .defaultScrollAnchor(.top, for: .alignment)
            .overlay {
                if !model.hasLoaded, model.errorMessage == nil { ProgressView().tint(NI.quiet) }
                if let error = model.errorMessage, !model.hasLoaded {
                    NILoadFailed(message: error) { Task { await model.load() } }.padding(.horizontal, 20).frame(maxHeight: .infinity, alignment: .top)
                }
            }
            .onChange(of: items.last?.id) { _, _ in
                guard model.focusMessageId == nil || scrolledToFocus else { return }
                withAnimation(.easeOut(duration: 0.2)) { proxy.scrollTo("bottom", anchor: .bottom) }
            }
            .onChange(of: model.hasLoaded) { _, loaded in
                guard loaded else { return }
                scrollToFocus(proxy, items: model.shown)
            }
            .onAppear {
                model.appeared()
                if model.hasLoaded { scrollToFocus(proxy, items: items) }
            }
            .onDisappear { model.disappeared() }
            .onChange(of: model.errorMessage) { _, problem in
                guard model.hasLoaded, let problem else { return }
                Toasts.shared.show(problem)
                model.errorMessage = nil
            }
        }
    }

    private func scrollToFocus(_ proxy: ScrollViewProxy, items: [TeamChatShownMessage]) {
        guard let focus = model.focusMessageId, !scrolledToFocus, let item = items.first(where: { $0.message.id == focus }) else { return }
        scrolledToFocus = true
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.1) {
            // Centering in a list shorter than the screen would leave a gap at its top.
            if overflows { proxy.scrollTo(item.id, anchor: .center) }
            highlighted = focus
            DispatchQueue.main.asyncAfter(deadline: .now() + 2.0) {
                withAnimation(.easeOut(duration: 0.6)) { highlighted = nil }
            }
        }
    }

    private func dayDivider(_ raw: String) -> some View {
        Text(TeamChatFormat.dayTitle(raw)).font(.ni(16)).foregroundStyle(NI.quiet)
            .frame(maxWidth: .infinity)
            .padding(.top, 2)
            .padding(.bottom, -1)
            .accessibilityAddTraits(.isHeader)
    }

    @ViewBuilder private var beginning: some View {
        if let channel = model.channel {
            let name = model.store.name(of: channel)
            VStack(spacing: 5) {
                let mine = channel.kind == .dm && channel.dmMemberId == model.me
                Text(channel.kind == .channel ? "This is the start of \(name)" : mine ? "Notes to yourself" : "Nothing between you and \(name) yet").ni(.title)
                Text(channel.kind == .channel ? (channel.topic?.isEmpty == false ? "\(channel.topic ?? ""). " : "") + "\(TeamChatInfo.readers(channel))." : mine ? "Only you can read this." : "Only the two of you can read it.")
                    .ni(.sub).foregroundStyle(NI.quiet).frame(maxWidth: 300)
            }
            .foregroundStyle(NI.foreground)
            .multilineTextAlignment(.center)
            .frame(maxWidth: .infinity)
            .padding(.horizontal, 34)
            .padding(.top, 170)
        }
    }
}
