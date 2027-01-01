//
//  TeamChatSearchPage.swift
//  Native Intelligence
//
//  Team chat's own search. Before anything is typed: the last searches,
//  people and channels. Then channels, people, messages and files, each
//  with how many, the typed words lit up. A message opens where it was said.
//

import SwiftUI

struct TeamChatSearchPage: View {
    @StateObject private var model: TeamChatSearchModel
    @ObservedObject private var store = TeamChatStore.shown
    @State private var choosing: Choice?
    @FocusState private var typing: Bool
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL

    private enum Choice: String, Identifiable { case from, place, when; var id: String { rawValue } }

    init(narrow: TeamChatNarrow) {
        _model = StateObject(wrappedValue: TeamChatSearchModel(narrow: narrow))
    }

    private var ready: Bool { TeamChatSearch.ready(model.query) }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                if model.canNarrow { chips.padding(.horizontal, -20) }
                if ready { results } else { before }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 20).padding(.top, 12).padding(.bottom, 24)
        }
        .scrollIndicators(.hidden)
        .scrollDismissesKeyboard(.immediately)
        .safeAreaInset(edge: .top, spacing: 0) {
            VStack(spacing: 6) { field; tabs }.background(NI.background)
        }
        .background(NI.background.ignoresSafeArea())
        .toolbar(.hidden, for: .navigationBar)
        .task(id: model.query) { await model.look() }
        .onAppear {
            #if DEBUG
            if PreviewServer.on { return preview() }
            #endif
            if model.query.isEmpty { typing = true }
        }
        .sheet(item: $choosing) { choice in
            switch choice {
            case .from: fromSheet
            case .place: placeSheet
            case .when: whenSheet
            }
        }
    }

    #if DEBUG
    private func preview() {
        guard model.query.isEmpty, let page = PreviewServer.value("-previewPage") else { return }
        switch page {
        case "PhTeamWho": model.query = "theo"
        case "PhTeamNoHit": model.query = "dahlias"
        case "PhTeamFound", "PhTsFrom", "PhTsIn", "PhTsWhen": model.query = "van"
        default: break
        }
        choosing = ["PhTsFrom": .from, "PhTsIn": .place, "PhTsWhen": .when][page]
    }
    #endif

    // MARK: - The top

    private var field: some View {
        HStack(spacing: 8) {
            HStack(spacing: 10) {
                NIIcon("search", size: 20).foregroundStyle(NI.quiet)
                TextField("", text: $model.query, prompt: Text("Search team chat").foregroundStyle(NI.quiet))
                    .font(.ni(16)).foregroundStyle(NI.foreground).focused($typing).submitLabel(.search).autocorrectionDisabled()
                    .onSubmit { model.keep() }
                    .accessibilityLabel("Search team chat")
                if !model.query.isEmpty, typing {
                    Button { model.query = ""; typing = true } label: { NIIcon("x", size: 18).foregroundStyle(NI.quiet).frame(width: 44, height: 44) }
                        .buttonStyle(.niPress).accessibilityLabel("Clear")
                }
            }
            .padding(.leading, 16).padding(.trailing, 4).frame(minHeight: 46)
            .niRaised(Capsule())
            Button("Cancel") { dismiss() }.font(.ni(16, .medium)).foregroundStyle(NI.foreground).frame(minHeight: 44).buttonStyle(.niPress)
        }
        .padding(.horizontal, 16)
    }

    private var tabs: some View {
        ScrollView(.horizontal) {
            HStack(spacing: 20) {
                ForEach(TeamChatSearchModel.Tab.allCases, id: \.self) { tab in
                    let on = model.tab == tab
                    Button { model.tab = tab } label: {
                        Text(tab.rawValue).font(.ni(15, .medium)).foregroundStyle(on ? NI.foreground : NI.quiet)
                            .frame(minHeight: 44)
                            .overlay(alignment: .bottom) { if on { NI.foreground.frame(height: 2) } }
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.niPress)
                    .accessibilityAddTraits(on ? .isSelected : [])
                }
            }
            .padding(.horizontal, 20)
        }
        .scrollIndicators(.hidden)
        .overlay(alignment: .bottom) { NI.line.frame(height: 1).allowsHitTesting(false) }
    }

    // MARK: - Who, where, when

    private var fromWords: String {
        switch model.narrow.from {
        case .anyone: "Anyone"
        case .agent: store.agentName
        case .member(let id): store.members[id]?.name ?? "Someone"
        }
    }
    private var placeWords: String {
        guard let id = model.narrow.place else { return "Anywhere" }
        return store.channel(id).map(store.heading(of:)) ?? "One place"
    }

    private var chips: some View {
        ScrollView(.horizontal) {
            HStack(spacing: 8) {
                chip("From", fromWords, .from)
                chip("In", placeWords, .place)
                chip("When", model.narrow.when.rawValue, .when)
            }
            .padding(.horizontal, 20)
        }
        .scrollIndicators(.hidden)
    }

    private func chip(_ name: String, _ value: String, _ choice: Choice) -> some View {
        Button { typing = false; choosing = choice } label: {
            HStack(spacing: 5) {
                Text(name).foregroundStyle(NI.quiet)
                Text(value).font(.ni(14, .medium)).foregroundStyle(NI.foreground).lineLimit(1).frame(maxWidth: 110).fixedSize(horizontal: true, vertical: false)
                NIIcon("chevron-down", size: 14).foregroundStyle(NI.quiet)
            }
            .font(.ni(14))
            .padding(.leading, 13).padding(.trailing, 10).frame(minHeight: 36)
            .background(NI.tintHover, in: Capsule())
            .frame(minHeight: 44).contentShape(Rectangle())
        }
        .buttonStyle(.niPress)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(name).accessibilityValue(value).accessibilityAddTraits(.isButton)
    }

    private func pick(_ title: String, detail: String? = nil, on: Bool, change: @escaping (inout TeamChatNarrow) -> Void) -> some View {
        Button { change(&model.narrow); choosing = nil } label: {
            NIRow(title: title, detail: detail.map(Text.init), trail: { if on { NIIcon("check", size: 20).foregroundStyle(NI.foreground) } })
        }
        .buttonStyle(.niPress)
        .accessibilityAddTraits(on ? .isSelected : [])
    }

    private var fromSheet: some View {
        NISheet {
            TeamChatSheetTitle(text: "From")
            pick("Anyone", on: model.narrow.from == .anyone) { $0.from = .anyone }
            ForEach(store.memberList.sorted { a, b in a.id != store.me && b.id == store.me }) { m in
                pick(m.name, detail: m.id == store.me ? "You" : nil, on: model.narrow.from == .member(m.id)) { $0.from = .member(m.id) }
            }
            pick(store.agentName, on: model.narrow.from == .agent) { $0.from = .agent }
        }
    }

    private var placeSheet: some View {
        NISheet {
            TeamChatSheetTitle(text: "In")
            pick("Anywhere", on: model.narrow.place == nil) { $0.place = nil }
            ForEach(store.channels.filter { $0.kind == .channel } + store.channels.filter { $0.kind == .dm }) { c in
                pick(store.heading(of: c), detail: c.kind == .dm ? "Direct message" : nil, on: model.narrow.place == c.id) { $0.place = c.id }
            }
        }
    }

    private var whenSheet: some View {
        NISheet {
            TeamChatSheetTitle(text: "When")
            ForEach(TeamChatNarrow.When.allCases, id: \.self) { when in
                pick(when.rawValue, on: model.narrow.when == when) { $0.when = when }
            }
        }
    }

    // MARK: - Before typing

    @ViewBuilder private var before: some View {
        if model.tab != .people, model.tab != .channels, !model.recent.isEmpty {
            head("Recent searches")
            ForEach(model.recent, id: \.self) { words in
                Button { model.query = words } label: { NIRow(title: words) { NIIcon("history", size: 20).foregroundStyle(NI.quiet) } }
                    .buttonStyle(.niPress)
            }
        }
        if !model.narrowed {
            if model.shows(.people) {
                let others = store.memberList.filter { $0.id != store.me && $0.displayName != nil }
                if !others.isEmpty {
                    head("People")
                    ForEach(others) { person($0) }
                }
            }
            if model.shows(.channels) {
                let channels = store.channels.filter { $0.kind == .channel }
                if !channels.isEmpty {
                    head("Channels")
                    ForEach(channels) { channel($0) }
                }
            }
        }
    }

    // MARK: - Found

    @ViewBuilder private var results: some View {
        if model.nothing {
            if model.canNarrow, model.narrow.isOn {
                TeamChatNothing(title: "Nothing with “\(model.query.trimmingCharacters(in: .whitespaces))”", detail: "Not with what you picked above.", icon: "search", button: "Look everywhere") { model.narrow = TeamChatNarrow() }
            } else {
                TeamChatNothing(title: "Nothing with “\(model.query.trimmingCharacters(in: .whitespaces))”", detail: "Not in any message, file, person or channel you can see here.", icon: "search", button: "Search everything else") { AppRouter.shared.open(.search) }
            }
        } else {
            if model.shows(.channels), !model.channels.isEmpty {
                head("Channels", model.channels.count)
                ForEach(model.channels) { channel($0) }
            }
            if model.shows(.people), !model.people.isEmpty {
                head("People", model.people.count)
                ForEach(model.people) { person($0) }
            }
            if model.shows(.messages), !model.messages.isEmpty {
                head("Messages", model.messages.count)
                ForEach(model.messages) { message($0) }
            }
            if model.shows(.files), !model.files.isEmpty {
                head("Files", model.files.count)
                ForEach(model.files) { file($0) }
            }
            switch model.phase {
            case .failed(let problem): NILoadFailed(message: problem) { Task { await model.look(wait: false) } }
            case .looking where model.found.isEmpty: ProgressView().tint(NI.quiet).frame(maxWidth: .infinity).padding(.top, 40)
            default: EmptyView()
            }
        }
        // True with or without something to show: what is picked only narrows what came back.
        if model.full, model.shows(.messages) || model.shows(.files) {
            Text("These come from the \(TeamChatSearch.most) best matches. Type more words to find others.").ni(.small).foregroundStyle(NI.quiet).padding(.top, 16)
        }
    }

    private func head(_ title: String, _ count: Int? = nil) -> some View { NIListHead(title, count: count) }

    private func person(_ member: TeamChatMember) -> some View {
        Button { model.keep(); TeamChatGo.open(.person(memberId: member.id)) } label: {
            TeamChatFoundRow(title: member.name, detail: member.id == store.me ? "You" : nil, query: model.query) { TeamChatAvatar(member: member, size: 36) }
        }
        .buttonStyle(.niPress)
        .disabled(member.id == store.me)
    }

    private func channel(_ c: TeamChatChannel) -> some View {
        Button { model.keep(); TeamChatGo.open(.channel(id: c.id, focus: nil)) } label: {
            TeamChatFoundRow(title: store.name(of: c), detail: c.topic.flatMap { $0.isEmpty ? nil : $0 }, query: model.query) { NIIcon("hash", size: 20).foregroundStyle(NI.quiet).frame(width: 24) }
        }
        .buttonStyle(.niPress)
    }

    private func place(_ hit: TeamChatFound) -> String {
        guard let c = store.channel(hit.channelId) else { return hit.place }
        return c.kind == .dm ? "Direct message" : store.heading(of: c)
    }

    private func message(_ hit: TeamChatFound) -> some View {
        Button { model.keep(); TeamChatGo.found(hit) } label: {
            HStack(alignment: .top, spacing: 14) {
                TeamChatAvatar(member: hit.authorMemberId.flatMap { store.members[$0] } ?? TeamChatMember(id: hit.messageId, userId: nil, displayName: hit.author, avatarUrl: nil), agent: hit.isAgent, size: 36)
                VStack(alignment: .leading, spacing: 1) {
                    HStack(alignment: .firstTextBaseline, spacing: 7) {
                        Text(hit.author).font(.ni(15, .semibold)).foregroundStyle(NI.quiet).lineLimit(1).layoutPriority(1)
                        Text(place(hit)).ni(.caption).foregroundStyle(NI.quiet).lineLimit(1)
                        Spacer(minLength: 0)
                        Text(TeamChatFormat.foundTime(hit.createdAt)).ni(.caption).foregroundStyle(NI.quiet).fixedSize()
                    }
                    TeamChatLit(text: hit.text, query: model.query).font(.ni(15)).foregroundStyle(NI.foreground).lineSpacing(3).lineLimit(2).multilineTextAlignment(.leading)
                }
            }
            .padding(.vertical, 11)
            .overlay(alignment: .bottom) { NI.line.frame(height: 1) }
            .contentShape(Rectangle())
            .accessibilityElement(children: .combine)
        }
        .buttonStyle(.niPress)
    }

    private func file(_ hit: TeamChatFound) -> some View {
        let who = hit.authorMemberId != nil || hit.isAgent ? TeamChatPeople.first(hit.author) : nil
        return Button {
            model.keep()
            // Words inside a file lead to where it was sent; its name, to the file itself.
            if let file = hit.file, !hit.inFile { TeamChatFileOpener.open(file, line: TeamChatFileOpener.line(who ?? "Someone", hit.createdAt), store: store, with: openURL) }
            else { TeamChatGo.found(hit) }
        } label: {
            TeamChatFoundRow(title: hit.inFile ? hit.text : hit.file?.name ?? hit.text, detail: [who, place(hit), TeamChatFormat.listTime(hit.createdAt)].compactMap { $0 }.joined(separator: ", "), query: model.query, litDetail: false) {
                TeamChatFileIcon(name: hit.file?.path ?? hit.text.split(separator: ":").first.map(String.init) ?? "").frame(width: 24)
            }
        }
        .buttonStyle(.niPress)
    }
}

private struct TeamChatFoundRow<Lead: View>: View {
    let title: String
    let detail: String?
    let query: String
    var litDetail = true
    @ViewBuilder let lead: Lead

    var body: some View {
        HStack(spacing: 14) {
            lead
            VStack(alignment: .leading, spacing: 1) {
                TeamChatLit(text: title, query: query).ni(.bodyMedium).lineLimit(2)
                if let detail { TeamChatLit(text: detail, query: litDetail ? query : "").ni(.small).foregroundStyle(NI.quiet).lineLimit(2) }
            }
            .multilineTextAlignment(.leading)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .foregroundStyle(NI.foreground)
        .padding(.vertical, 10)
        .frame(minHeight: 64)
        .overlay(alignment: .bottom) { NI.line.frame(height: 1) }
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}
