import SwiftUI

/// Everything: the computer's left column. You rarely need it, because you can ask.
struct MenuPage: View {
    @ObservedObject private var workspace = WorkspaceService.shared
    @ObservedObject private var account = SupabaseManager.shared
    @ObservedObject private var chat = ChatSessionStore.shared.general
    @ObservedObject private var team = TeamChatStore.shared
    @State private var switching = false
    /// The sections this workspace has; nil shows them all until it is known.
    @State private var features: Set<String>?

    private let router = AppRouter.shared

    var body: some View {
        NIPageFrame(leading: .close) {
            Button { switching = true } label: {
                HStack(spacing: 6) {
                    Text(spaceName).font(.ni(16, .semibold)).lineLimit(1)
                    NIIcon("chevron-down", size: 16)
                }
                .foregroundStyle(NI.foreground)
                .frame(minHeight: 44)
            }
            .buttonStyle(.niPress)
        } trailing: {
            NIRoundButton(icon: "search", label: "Search") { router.open(.search) }
        } content: {
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    row("Mail", .mail, needs: "email") { .mail(.list) }
                    row("Calendar", .calendar) { .calendar(.day(nil)) }
                    row("Team chat", .teamChat, count: team.channels.reduce(0) { $0 + $1.unread }) { .team(.list) }
                    row("Drive", .drive) { .drive(.list) }
                    if has("crm") {
                        NIListHead("Customers")
                        row("Leads", icon: "phone-incoming", NI.Ink.amber) { .leads(.list) }
                        row("Contacts", icon: "user", NI.Ink.amber) { .people(.list) }
                        row("Companies", icon: "building-2", NI.Ink.amber) { .people(.companies) }
                        row("Deals", icon: "handshake", NI.Ink.amber) { .deals(.list) }
                    }
                    NIListHead("Growing")
                    row("Website", icon: "globe", NI.Ink.teal) { .grow(.website) }
                    row("Outreach", .outreach, needs: "sequences") { .grow(.outreach) }
                    row("SEO", .seo, needs: "seo") { .grow(.seo) }
                    NIListHead("Work")
                    row("Agents", .agents) { .agents(.list) }
                    row("Reviews", .reviews) { .reviews(.list) }
                    if !earlier.isEmpty {
                        NIListHead("Earlier chats")
                        ForEach(earlier) { item in
                            Button { router.open(.earlierChat(id: item.id, title: name(item))) } label: { NIRow(title: name(item)) }
                                .buttonStyle(.niPress)
                        }
                    }
                }
                .padding(.horizontal, 20)
                .padding(.bottom, 20)
            }
            .scrollIndicators(.hidden)
            .safeAreaInset(edge: .bottom, spacing: 0) {
                Button { router.open(.settings(.main)) } label: {
                    NIRow(title: account.personName, detail: Text("Settings"), minHeight: 52, line: false) { NIAvatar(name: account.personName, size: 38) }
                }
                .buttonStyle(.niPress)
                .padding(.horizontal, 22)
                .padding(.top, 18)
                .background { LinearGradient(stops: [.init(color: NI.background.opacity(0), location: 0), .init(color: NI.background, location: 0.3)], startPoint: .top, endPoint: .bottom).ignoresSafeArea() }
            }
        }
        .onAppear {
            #if DEBUG
            if PreviewServer.value("-previewPage") == "PhSpaces" { switching = true }
            #endif
        }
        .sheet(isPresented: $switching) { SpacesSheet() }
        .task {
            await chat.loadChatHistory()
            struct Answer: Decodable { let edition: String?; let effectiveFeatures: Features? }
            enum Features: Decodable {
                case all, some([String])
                init(from decoder: Decoder) throws {
                    let c = try decoder.singleValueContainer()
                    self = (try? c.decode([String].self)).map(Features.some) ?? .all
                }
            }
            if let answer: Answer = try? await AppAPI.call("GET", "/api/account/workspace/features"), case .some(let list)? = answer.effectiveFeatures { features = Set(list) }
        }
    }

    private var spaceName: String {
        #if DEBUG
        if PreviewServer.on { return "Fernhill Flower Shop" }
        #endif
        return workspace.activeWorkspace?.name ?? "Your space"
    }

    private func has(_ feature: String?) -> Bool { feature == nil || features == nil || features!.contains(feature!) }

    private var earlier: [iOSChatHistoryItem] { Array(chat.chatSessions.filter { $0.id != chat.currentSessionId }.prefix(12)) }
    private func name(_ item: iOSChatHistoryItem) -> String { [item.title, item.preview].compactMap { $0 }.first { !$0.isEmpty } ?? "A chat" }

    @ViewBuilder
    private func row(_ title: String, _ section: NISection, needs feature: String? = nil, count: Int = 0, to route: @escaping () -> AppRoute) -> some View {
        if has(feature) { button(title, count, route) { NISectionIcon(section, size: 21) } }
    }

    private func row(_ title: String, icon: String, _ ink: Color, to route: @escaping () -> AppRoute) -> some View {
        button(title, 0, route) { NIIcon(icon, size: 21).foregroundStyle(ink) }
    }

    private func button(_ title: String, _ count: Int, _ route: @escaping () -> AppRoute, @ViewBuilder icon: () -> some View) -> some View {
        Button { router.open(route()) } label: {
            NIRow(title: title, minHeight: 48, line: false, lead: icon) {
                if count > 0 { Text("\(count)").font(.ni(14)).foregroundStyle(NI.quiet) }
            }
            .padding(.horizontal, 6)
        }
        .buttonStyle(.niPress)
        .accessibilityValue(count > 0 ? "\(count) new" : "")
    }
}

/// The spaces the person belongs to. A space being recorded into can't be left.
struct SpacesSheet: View {
    @ObservedObject private var workspace = WorkspaceService.shared
    @ObservedObject private var recording = iOSRecordingService.shared
    @Environment(\.dismiss) private var dismiss
    @State private var moving: UUID?

    var body: some View {
        NISheet {
            ForEach(workspace.workspaces) { space in
                Button {
                    guard space.id != workspace.workspaceId else { return dismiss() }
                    guard !recording.hasActiveSession else { return Toasts.shared.show("Stop the recording first.") }
                    moving = space.id
                    Task {
                        AgentCall.shared.stop()
                        do {
                            try await workspace.switchWorkspace(to: space.id)
                            dismiss()
                            AppRouter.shared.go(to: .home)
                            await NeedsYou.shared.refresh()
                        } catch { Toasts.shared.show(AppAPI.words(error)) }
                        moving = nil
                    }
                } label: {
                    NIRow(title: space.name, lead: { NIAvatar(name: space.name, size: 36) }) {
                        if moving == space.id { ProgressView() }
                        else if space.id == workspace.workspaceId { NIIcon("check", size: 20).foregroundStyle(NI.foreground) }
                    }
                }
                .buttonStyle(.niPress)
                .disabled(moving != nil)
            }
        }
    }
}
