import SwiftUI

/// The signed-in app: one of the bar's places, the pages over it, and what covers everything.
struct AppShell: View {
    @ObservedObject private var router = AppRouter.shared
    @ObservedObject private var first = FirstTalk.shared
    @ObservedObject private var toasts = Toasts.shared
    @ObservedObject private var space = WorkspaceService.shared
    @State private var newPassword = false
    @ObservedObject private var asked = AskAnywhere.shared
    @Environment(\.scenePhase) private var phase

    var body: some View {
        NavigationStack(path: $router.path) {
            ZStack {
                switch router.place {
                case .home: HomeView()
                case .todo: TodoHome()
                case .made: MadeHome()
                case .team: iOSTeamChatListView(place: true)
                case .agent: AgentHome(place: true)
                }
            }
            .toolbar(.hidden, for: .navigationBar)
            .navigationDestination(for: AppRoute.self) { route in
                // One page put in another's place is a new page, not the old one with new words.
                AppPages(route: route).id(route)
            }
        }
        .toastHost(above: (router.path.isEmpty ? 142 : 76) + (toasts.overButtons > 0 ? 66 : 0))
        .overlay(alignment: .bottom) { BrowserWindow() }
        .overlay { if first.stage == .meet { MeetPage().transition(.opacity) } }
        .animation(.easeOut(duration: 0.25), value: first.stage == .meet)
        .sheet(isPresented: $newPassword) { NewPassword() }
        .tint(NI.agent)
        .sheet(item: $asked.answer) { AskedSheet(question: $0) }
        .fullScreenCover(item: $router.cover) { cover in
            switch cover {
            case .recording: RecordingPage()
            case .camera: CameraPage()
            }
        }
        .onChange(of: router.cover) { previous, now in
            // One light refresh when the recorder closes makes Captures right however it was closed.
            // Not while it is still recording: closing the page only puts it away, and the half-written
            // row would show up as a finished capture.
            guard previous == .recording, now != .recording, !iOSRecordingService.shared.hasActiveSession else { return }
            Task { await NotesService.shared.refreshNotesLightweight() }
        }
        .onChange(of: router.homeShowing, initial: true) { _, showing in TeamChatRouter.shared.chatOpen = showing }
        .onChange(of: phase) { previous, now in
            // Recordings that were on their way when the app was put away go on, a talk or not.
            if now == .active, previous != .active { Task { await HeldCaptures.shared.go() } }
            guard now == .active, previous != .active, !AgentCall.shared.isOn else { return }
            ChatSessionStore.shared.prewarm()
            Task {
                await NeedsYou.shared.refresh()
                if NIBar.used == .agent { await TeamChatStore.shared.refresh() }
                await ChatSessionStore.shared.general.catchUp()
                await Outbox.shared.go()
            }
        }
        // A tapped push from the agent goes to the conversation.
        .onReceive(TeamChatRouter.shared.$chatRequest.dropFirst()) { _ in
            router.cover = nil
            asked.answer = nil
            router.go(to: .home)
            Task { await ChatSessionStore.shared.general.catchUp() }
        }
        .onReceive(NotificationCenter.default.publisher(for: .openRecordingSheet)) { _ in
            PendingCaptureStart.clear()
            router.bring(.recording)
        }
        // Nothing can be asked before the space is known, and a cold start gets here first.
        .task(id: space.workspaceId) {
            guard space.workspaceId != nil else { return }
            async let name: Void = OwnAgent.shared.refresh()
            async let needs: Void = NeedsYou.shared.refresh()
            // The bar counts what is unread.
            if NIBar.used == .agent { await TeamChatStore.shared.refresh() }
            _ = await (name, needs)
        }
        .task { await BrowserWatch.shared.keep() }
        .task(id: space.workspaceId) { await WidgetNews.shared.keep() }
        .task {
            ChatSessionStore.shared.prewarm()
            newPassword = NewPassword.wanted != nil
            Task { await FirstTalk.shared.check() }
            Task { await Outbox.shared.go() }
            Task { await OwnAgent.shared.refresh() }
            _ = HeldCaptures.shared
            #if DEBUG
            if PreviewServer.on { await TeamChatStore.shared.refresh() }
            #endif
            // The Action Button on a cold launch: the request was parked, because nothing was listening yet.
            if PendingCaptureStart.consume() { router.cover = .recording }
            await NeedsYou.shared.keepFresh()
        }
    }
}

/// Every page over the bar's places.
struct AppPages: View {
    let route: AppRoute

    var body: some View {
        switch route {
        case .menu: MenuPage()
        case .search: SearchPage()
        case .chats: ChatsPage()
        case .newChat: EarlierChatPage()
        case .earlierChat(let id, let title): EarlierChatPage(id: id, title: title)
        case .answer(let answer, let at): AnswerPage(answer: answer, at: at)
        case .agents(let route): AgentsPages(route: route)
        case .todo(let route): TodoPages(route: route)
        case .made: MadeHome(place: false)
        case .captures(let route): CapturesPages(route: route)
        case .projects(let route): ProjectsPages(route: route)
        case .mail(let route): MailPages(route: route)
        case .calendar(let route): CalendarPages(route: route)
        case .leads(let route): LeadsPages(route: route)
        case .people(let route): PeoplePages(route: route)
        case .deals(let route): DealsPages(route: route)
        case .drive(let route): DrivePages(route: route)
        case .grow(let route): GrowPages(route: route)
        case .reviews(let route): ReviewsPages(route: route)
        case .settings(let route): SettingsPages(route: route)
        case .team(let route): TeamPages(route: route)
        case .browser: BrowserPage()
        }
    }
}

/// Team chat's own pages.
struct TeamPages: View {
    let route: TeamChatRoute

    var body: some View {
        switch route {
        case .list:
            iOSTeamChatListView()
        case let .channel(id, focus):
            iOSTeamChatConversationView(channelId: id, focus: focus).id("\(id):\(focus ?? "")")
        case let .thread(channelId, rootId, focus):
            iOSTeamChatThreadView(channelId: channelId, rootId: rootId, focus: focus).id("\(rootId):\(focus ?? "")")
        case .unread: TeamChatUnreadPage()
        case .threads: TeamChatThreadsPage()
        case .mentions: TeamChatMentionsPage()
        case .new: TeamChatNewMessagePage()
        case let .search(narrow): TeamChatSearchPage(narrow: narrow)
        case let .about(id): TeamChatChannelPage(channelId: id)
        case let .person(id): TeamChatPersonPage(memberId: id)
        case let .files(id): TeamChatFilesPage(channelId: id)
        case let .file(file, line): TeamChatFilePage(file: file, line: line)
        }
    }
}
