//
//  TeamChatAboutPages.swift
//  Native Intelligence
//
//  The page about a channel (search, call, notifications, its name and topic,
//  its files, who can read it), the page about a teammate, and the files
//  sent in either one.
//

import SwiftUI

@MainActor
enum TeamChatInfo {
    /// Who can read a channel, in a sentence.
    static func readers(_ channel: TeamChatChannel) -> String {
        channel.teamId == nil ? "Everyone at \(TeamChatSpace.name) can read it" : "Everyone on its team can read it"
    }

    static var canCall: Bool {
        #if DEBUG
        if PreviewServer.on { return true }
        #endif
        return TeamCallCenter.shared.available
    }

    static func count(_ files: [TeamChatFound]) -> String {
        // Only the newest messages with files are read.
        Set(files.map(\.messageId)).count >= TeamChatSearches.mostFiles ? "\(files.count)+" : "\(files.count)"
    }
}

// MARK: - A channel

struct TeamChatChannelPage: View {
    let channelId: String
    @ObservedObject private var store = TeamChatStore.shown
    @ObservedObject private var latest = TeamChatLatest.shared
    @ObservedObject private var calls = TeamCallCenter.shared
    @State private var files: [TeamChatFound] = []
    @State private var choosingBell = false
    @State private var editing = false

    var body: some View {
        NIPage("") {
            if let channel = store.channel(channelId) {
                top(channel)
                if channel.canManage == true || !files.isEmpty {
                    NIGroup(inset: 37) {
                        if channel.canManage == true {
                            Button { editing = true } label: { NIGroupRow(icon: "pencil", title: "Name and topic") }.buttonStyle(.niPress)
                        }
                        if !files.isEmpty {
                            Button { TeamChatGo.open(.files(channelId: channelId)) } label: { NIGroupRow(icon: "files", title: "Files", value: TeamChatInfo.count(files)) }.buttonStyle(.niPress)
                        }
                    }
                }
                people(channel)
            } else {
                TeamChatNothing(title: "This channel isn’t here", detail: "It may have been closed.")
            }
        }
        .task {
            files = (try? await TeamChatSearches.files(in: channelId, store: store)) ?? []
            await latest.refresh(store)
        }
        .sheet(isPresented: $choosingBell) { if let channel = store.channel(channelId) { TeamChatBellSheet(channel: channel, store: store) } }
        .sheet(isPresented: $editing) { if let channel = store.channel(channelId) { TeamChatEditSheet(channel: channel, store: store) } }
        #if DEBUG
        .task {
            switch PreviewServer.value("-previewPage") { case "PhBell": choosingBell = true; case "PhChanEdit": editing = true; default: break }
        }
        #endif
    }

    private func top(_ channel: TeamChatChannel) -> some View {
        VStack(spacing: 0) {
            NIIcon("hash", size: 36).foregroundStyle(NI.quiet).frame(width: 84, height: 84)
                .background(NI.muted, in: RoundedRectangle(cornerRadius: 28, style: .continuous))
                .accessibilityHidden(true)
            Text(store.name(of: channel)).ni(.title).padding(.top, 16).accessibilityAddTraits(.isHeader)
            if let topic = channel.topic, !topic.isEmpty { Text(topic).ni(.sub).foregroundStyle(NI.quiet).padding(.top, 2) }
            HStack(spacing: 12) {
                TeamChatAct(icon: "search", title: "Search") { TeamChatGo.open(.search(TeamChatNarrow(place: channelId))) }
                if TeamChatInfo.canCall {
                    TeamChatAct(icon: "phone", title: calls.session?.channelId == channelId ? "Open the call" : "Call") {
                        Task { await calls.call(channelId: channelId, kind: .channel, label: store.title(of: channel)) }
                    }
                }
                TeamChatAct(icon: channel.notify == .muted ? "bell-off" : "bell", title: "Notifications") { choosingBell = true }
                    .accessibilityValue(TeamChatBellSheet.words(channel.notify))
            }
            .padding(.top, 18)
        }
        .foregroundStyle(NI.foreground)
        .multilineTextAlignment(.center)
        .frame(maxWidth: .infinity)
        .padding(.top, 10)
    }

    private func people(_ channel: TeamChatChannel) -> some View {
        NIGroup(TeamChatInfo.readers(channel), inset: 48) {
            if let readers = TeamChatPeople.readers(of: channel, members: store.memberList, teams: latest.teams) {
                ForEach(readers.sorted { a, b in a.id != store.me && b.id == store.me }) { member in
                    if member.id == store.me {
                        person(member, "You", opens: false)
                    } else {
                        Button { TeamChatGo.open(.person(memberId: member.id)) } label: { person(member, nil, opens: true) }.buttonStyle(.niPress)
                    }
                }
            }
            Button { AppRouter.shared.open(.agents(.mine)) } label: {
                TeamChatPersonRow(name: store.agentName, detail: "Answers when you write @\(store.agentName)", opens: true) { TeamChatAvatar(member: nil, agent: true, size: 36) }
            }
            .buttonStyle(.niPress)
        }
    }

    private func person(_ member: TeamChatMember, _ detail: String?, opens: Bool) -> some View {
        TeamChatPersonRow(name: member.name, detail: detail, opens: opens) { TeamChatAvatar(member: member, size: 36) }
    }
}

private struct TeamChatPersonRow<Lead: View>: View {
    let name: String
    let detail: String?
    let opens: Bool
    @ViewBuilder let lead: Lead

    var body: some View {
        HStack(spacing: 12) {
            lead
            VStack(alignment: .leading, spacing: 1) {
                Text(name).ni(.bodyMedium).foregroundStyle(NI.foreground)
                if let detail { Text(detail).ni(.small).foregroundStyle(NI.quiet) }
            }
            .multilineTextAlignment(.leading)
            Spacer(minLength: 0)
            if opens { NIChevron() }
        }
        .padding(.vertical, 9).frame(minHeight: 56).contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}

// MARK: - A teammate

struct TeamChatPersonPage: View {
    let memberId: String
    @ObservedObject private var store = TeamChatStore.shown
    @ObservedObject private var calls = TeamCallCenter.shared
    @State private var contact: TeamChatSearches.Contact?
    @State private var files: [TeamChatFound] = []
    @State private var bell: TeamChatChannel?

    private var chat: TeamChatChannel? { store.channels.first { $0.kind == .dm && $0.dmMemberId == memberId } }

    var body: some View {
        NIPage("") {
            if let member = store.members[memberId] {
                VStack(spacing: 0) {
                    TeamChatAvatar(member: member, size: 96)
                    Text(member.name).ni(.title).foregroundStyle(NI.foreground).multilineTextAlignment(.center).padding(.top, 16).accessibilityAddTraits(.isHeader)
                    HStack(spacing: 12) {
                        TeamChatAct(icon: "message-circle", title: "Message") { TeamChatGo.write(to: member, store: store, then: TeamChatGo.channel) }
                        if TeamChatInfo.canCall {
                            TeamChatAct(icon: "phone", title: chat != nil && calls.session?.channelId == chat?.id ? "Open the call" : "Call") {
                                TeamChatGo.write(to: member, store: store) { id in Task { await calls.call(channelId: id, kind: .dm, label: member.name) } }
                            }
                        }
                        TeamChatAct(icon: "search", title: "Search") { TeamChatGo.open(.search(TeamChatNarrow(from: .member(memberId)))) }
                    }
                    .padding(.top, 18)
                }
                .frame(maxWidth: .infinity)
                .padding(.top, 10)
                rows(member)
            } else {
                TeamChatNothing(title: "This person isn’t here")
            }
        }
        .task {
            contact = await TeamChatSearches.contact(of: memberId)
            if let chat { files = (try? await TeamChatSearches.files(in: chat.id, store: store)) ?? [] }
        }
        .sheet(item: $bell) { TeamChatBellSheet(channel: $0, store: store) }
    }

    @ViewBuilder private func rows(_ member: TeamChatMember) -> some View {
        let email = contact?.email.flatMap { $0.isEmpty ? nil : $0 }
        if email != nil || chat != nil || contact != nil {
            NIGroup(inset: 37) {
                if let email {
                    Button { AppRouter.shared.open(.mail(.compose(to: email, name: member.name))) } label: { NIGroupRow(icon: "mail", title: "Email", value: email) }.buttonStyle(.niPress)
                }
                if let chat, !files.isEmpty {
                    Button { TeamChatGo.open(.files(channelId: chat.id)) } label: { NIGroupRow(icon: "files", title: "Files", value: TeamChatInfo.count(files)) }.buttonStyle(.niPress)
                }
                if let contact {
                    Button { AppRouter.shared.open(.people(.person(id: contact.id))) } label: { NIGroupRow(icon: "contact", title: "Contact page") }.buttonStyle(.niPress)
                }
                if let chat {
                    Button { bell = chat } label: { NIGroupRow(icon: chat.notify == .muted ? "bell-off" : "bell", title: "Notifications", value: TeamChatBellSheet.short(chat.notify)) }.buttonStyle(.niPress)
                }
            }
        }
    }
}

// MARK: - Files

/// The files sent in a channel, or between two people.
struct TeamChatFilesPage: View {
    let channelId: String
    @ObservedObject private var store = TeamChatStore.shown
    @Environment(\.openURL) private var openURL
    @State private var files: [TeamChatFound]?
    @State private var problem: String?

    private var place: String {
        guard let channel = store.channel(channelId) else { return "" }
        return channel.kind == .dm ? "With \(TeamChatPeople.first(store.name(of: channel)))" : store.heading(of: channel)
    }

    var body: some View {
        NIPage(leading: .back, refresh: { await load() }) {
            TeamChatPill(title: "Files", detail: place).teamHeader(full: true)
        } trailing: { EmptyView() } content: {
            if let files {
                if files.isEmpty { TeamChatNothing(title: "No files here yet") }
                LazyVStack(spacing: 0) {
                    ForEach(files) { one in
                        if let file = one.file {
                            let who = one.authorMemberId == store.me && store.me != nil ? "You" : TeamChatPeople.first(one.author)
                            Button { TeamChatFileOpener.open(file, line: TeamChatFileOpener.line(who, one.createdAt), store: store, with: openURL) } label: {
                                NIRow(title: file.name, detail: Text("\(who), \(TeamChatFormat.day(one.createdAt))"), lead: { TeamChatFileIcon(name: file.path) }, trail: { NIChevron() })
                            }
                            .buttonStyle(.niPress)
                        }
                    }
                }
                if Set(files.map(\.messageId)).count >= TeamChatSearches.mostFiles {
                    Text("Only the newest files are here.").ni(.small).foregroundStyle(NI.quiet).padding(.top, 14)
                }
            } else if let problem {
                NILoadFailed(message: problem) { Task { await load() } }
            } else {
                ProgressView().tint(NI.quiet).frame(maxWidth: .infinity).padding(.top, 40)
            }
        }
        .task { await load() }
    }

    private func load() async {
        do { files = try await TeamChatSearches.files(in: channelId, store: store); problem = nil }
        catch { if files == nil { problem = AppAPI.words(error) } }
    }
}

/// A picture on its own.
struct TeamChatFilePage: View {
    let file: TeamChatAttachment
    let line: String

    var body: some View {
        NIPage(file.name) {
            Text(line).ni(.small).foregroundStyle(NI.quiet).frame(maxWidth: .infinity)
            TeamChatFileImage(attachment: file, store: .shared, widest: .infinity)
                .frame(maxWidth: .infinity).padding(.top, 16)
        }
    }
}
