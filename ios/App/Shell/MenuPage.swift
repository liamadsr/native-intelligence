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
                    row("Projects", icon: "folder-kanban", NI.Ink.amber) { .projects(.list) }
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
            if PreviewServer.value("-previewPage")?.hasPrefix("PhSpaces") == true { switching = true }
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

/// The spaces the person belongs to. While something records, it belongs to this one: the others wait.
struct SpacesSheet: View {
    @ObservedObject private var workspace = WorkspaceService.shared
    @ObservedObject private var recording = iOSRecordingService.shared
    @Environment(\.dismiss) private var dismiss
    @State private var moving: UUID?
    @State private var people: [UUID: Int] = [:]
    @State private var naming = false
    @State private var name = ""

    private var spaces: [Space] {
        #if DEBUG
        if PreviewServer.on { return Space.preview }
        #endif
        return workspace.workspaces.map { Space(id: $0.id, name: $0.name, slug: $0.slug) }
    }

    private struct Space: Identifiable {
        let id: UUID
        let name: String
        let slug: String
        #if DEBUG
        @MainActor static let preview = [Space(id: PreviewServer.workspace, name: "Fernhill Flower Shop", slug: "fernhill")]
            + (PreviewServer.value("-previewPage") == "PhSpacesRec" ? [Space(id: UUID(), name: "Fernhill Flower Shop", slug: "fernhill-2")] : [])
            + [Space(id: UUID(), name: "Alex, personal", slug: "alex")]
        #endif
    }

    private var here: UUID? {
        #if DEBUG
        if PreviewServer.on { return PreviewServer.workspace }
        #endif
        return workspace.workspaceId
    }

    var body: some View {
        NISheet {
            ForEach(spaces) { space in
                let off = recording.hasActiveSession && space.id != here
                Button { move(to: space.id) } label: {
                    NIRow(title: space.name, detail: detail(space).map(Text.init), lead: { NIAvatar(name: space.name.split(separator: " ").prefix(2).joined(separator: " "), size: 36) }) {
                        if moving == space.id { ProgressView() }
                        else if space.id == here { NIIcon("check", size: 20).foregroundStyle(NI.foreground) }
                    }
                }
                .buttonStyle(.niPress)
                .disabled(moving != nil || off)
                .opacity(off ? 0.45 : 1)
                .accessibilityAddTraits(space.id == here ? .isSelected : [])
            }
            if recording.hasActiveSession {
                HStack(spacing: 12) {
                    NIIcon("circle-dot", size: 20).foregroundStyle(NI.recordRed)
                    Text("Finish the recording first, and then you can switch.").ni(.small).foregroundStyle(NI.foreground).frame(maxWidth: .infinity, alignment: .leading)
                    Button("Finish") { dismiss(); RecordingBar.finish() }.buttonStyle(.niSmall())
                }
                .padding(.vertical, 12).padding(.leading, 16).padding(.trailing, 12)
                .background(NI.muted, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
                .padding(.top, 14)
            } else {
                Button { naming = true } label: { NIRow(title: "A new workspace", line: false) { NIIcon("plus", size: 22).foregroundStyle(NI.foreground).frame(width: 36) } }
                    .buttonStyle(.niPress)
                    .disabled(moving != nil)
            }
        }
        .alert("A new workspace", isPresented: $naming) {
            TextField("What it’s for", text: $name)
            Button("Cancel", role: .cancel) {}
            Button("Make it") { make() }
        }
        .task { await count() }
    }

    /// Two with the same name are told apart by their address.
    private func detail(_ space: Space) -> String? {
        let who = people[space.id].map { $0 <= 1 ? "only you" : $0 == 2 ? "you and one other" : "you and \($0 - 1) others" }
        let twin = spaces.contains { $0.id != space.id && $0.name == space.name } ? space.slug : nil
        guard let line = twin.map({ slug in who.map { "\(slug), \($0)" } ?? slug }) ?? who else { return nil }
        return twin == nil ? line.prefix(1).uppercased() + line.dropFirst() : line
    }

    private func count() async {
        struct Answer: Decodable { struct Row: Decodable { let id: UUID; let memberCount: Int? }; let workspaces: [Row] }
        guard let answer: Answer = try? await AppAPI.call("GET", "/api/account/workspace/list") else { return }
        people = Dictionary(answer.workspaces.compactMap { row in row.memberCount.map { (row.id, $0) } }) { first, _ in first }
    }

    private func move(to id: UUID) {
        guard id != here else { return dismiss() }
        moving = id
        Task {
            AgentCall.shared.stop()
            do {
                try await workspace.switchWorkspace(to: id)
                dismiss()
                AppRouter.shared.go(to: .home)
                await NeedsYou.shared.refresh()
            } catch { Toasts.shared.show(AppAPI.words(error)) }
            moving = nil
        }
    }

    private func make() {
        let words = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !words.isEmpty else { return }
        name = ""
        struct Answer: Decodable { struct Made: Decodable { let id: UUID }; let workspace: Made }
        Task {
            do {
                let answer: Answer = try await AppAPI.call("POST", "/api/account/workspace", body: ["name": words])
                move(to: answer.workspace.id)
            } catch { Toasts.shared.show(AppAPI.words(error)) }
        }
    }
}
