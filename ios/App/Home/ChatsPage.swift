import SwiftUI

/// The chats the person had with the agent. What the team writes to each other is in Team chat.
struct ChatsPage: View {
    @ObservedObject private var home = ChatSessionStore.shared.general
    @ObservedObject private var space = WorkspaceService.shared
    @State private var asked = ""
    @State private var looked = false

    private let router = AppRouter.shared

    private var earlier: [iOSChatHistoryItem] { home.chatSessions.filter { $0.id != home.currentSessionId } }

    var body: some View {
        NIPageFrame(leading: .back) { NIBarTitle("Chats") } trailing: {
            NIRoundButton(icon: "square-pen", label: "New chat") { router.open(.newChat) }
        } content: {
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    if !earlier.isEmpty { list }
                    else if !looked, !home.historyFailed { ProgressView().frame(maxWidth: .infinity).padding(.top, 40) }
                    else if home.historyFailed {
                        NIEmpty(title: "Your chats didn’t load.")
                        Button("Try again") { Task { await look() } }.buttonStyle(.niSmall()).padding(.top, 16)
                    } else { none }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 20)
                .padding(.bottom, 20)
            }
            .scrollIndicators(.hidden)
            .scrollDismissesKeyboard(.interactively)
            .refreshable { if await home.loadChatHistory() { looked = true } }
        }
        .task(id: space.workspaceId) { await look() }
    }

    private func look() async {
        looked = false
        #if DEBUG
        if PreviewServer.on { return looked = true }
        #endif
        looked = await home.loadChatHistory()
    }

    @ViewBuilder
    private var list: some View {
        NISearchField(placeholder: "Search your chats", words: $asked).padding(.top, 4)
        let found = home.chatSessions.filter { asked.isEmpty || ChatRules.matches($0.name, asked) }
        ForEach(ChatRules.days(found, at: \.at), id: \.title) { day in
            Text(day.title).font(.ni(14, .semibold)).foregroundStyle(NI.quiet).accessibilityAddTraits(.isHeader)
                .padding(.top, 24).padding(.bottom, 2)
            ForEach(day.chats) { row($0, in: day.title) }
        }
        if found.isEmpty { NIEmpty(title: "No chat with that name.").padding(.top, 14) }
    }

    private func row(_ chat: iOSChatHistoryItem, in day: String) -> some View {
        let isHome = chat.id == home.currentSessionId
        return Button { isHome ? router.go(to: .home) : router.open(.earlierChat(id: chat.id, title: chat.name)) } label: {
            NIRow(title: chat.name, detail: chat.title?.isEmpty == false ? chat.preview.map { Text($0) } : nil, minHeight: 52, line: false, trail: {
                Text(isHome ? "Home" : chat.at.map { day == "Earlier" ? TodoRules.past($0) : $0.formatted(date: .omitted, time: .shortened) } ?? "").font(.ni(14)).lineLimit(1)
            })
        }
        .buttonStyle(.niPress)
    }

    private var none: some View {
        VStack(spacing: 6) {
            Text("No earlier chats").ni(.title)
            Text("Today’s chat is on Home. Older ones are kept here.").ni(.sub).foregroundStyle(NI.quiet).frame(maxWidth: 200)
            Button { router.open(.newChat) } label: { HStack(spacing: 8) { NIIcon("square-pen", size: 18); Text("Start a new chat") } }
                .buttonStyle(NIButtonStyle(kind: .second, wide: false)).padding(.top, 16)
        }
        .multilineTextAlignment(.center)
        .foregroundStyle(NI.foreground)
        .frame(maxWidth: .infinity)
        .padding(.top, 150)
    }
}
