import SwiftUI

/// Search: everything, by its name or the words in it.
struct SearchPage: View {
    @State private var words = ""
    @State private var found: [Hit] = []
    @State private var state = Loading.idle
    @FocusState private var typing: Bool
    @ObservedObject private var needs = NeedsYou.shared
    @Environment(\.dismiss) private var dismiss

    private enum Loading: Equatable { case idle, looking, done, failed(String) }

    struct Hit: Identifiable {
        let id: String
        let title: String
        let detail: String
        let section: NISection
        /// Instead of the section's, for things that have no section.
        var icon: String?
        let route: AppRoute?
        let score: Double
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) { results }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 20)
                .padding(.vertical, 10)
        }
        .scrollIndicators(.hidden)
        .scrollDismissesKeyboard(.interactively)
        .safeAreaInset(edge: .top, spacing: 0) {
            HStack(spacing: 8) {
                HStack(spacing: 10) {
                    NIIcon("search", size: 20).foregroundStyle(NI.quiet)
                    TextField("", text: $words, prompt: Text("Search").foregroundStyle(NI.quiet))
                        .font(.ni(17)).focused($typing).submitLabel(.search).autocorrectionDisabled()
                        .foregroundStyle(NI.foreground)
                    if !words.isEmpty {
                        Button { words = ""; typing = true } label: { NIIcon("x", size: 18).foregroundStyle(NI.quiet).frame(width: 36, height: 44) }
                            .buttonStyle(.niPress).accessibilityLabel("Clear")
                    }
                }
                .padding(.leading, 16).padding(.trailing, 6).frame(minHeight: 48)
                .niRaised(Capsule())
                Button("Cancel") { dismiss() }.font(.ni(16, .medium)).foregroundStyle(NI.foreground).frame(minHeight: 44).buttonStyle(.niPress)
            }
            .padding(.horizontal, 16)
            .padding(.bottom, 8)
            .background(NI.background)
        }
        .safeAreaInset(edge: .bottom, spacing: 0) { NIDock(ask: NIAsk(placeholder: "Or ask it as a question")) }
        .background(NI.background.ignoresSafeArea())
        .toolbar(.hidden, for: .navigationBar)
        .onAppear {
            #if DEBUG
            if PreviewServer.on { return words = PreviewServer.value("-previewPage") == "PhSearchNone" ? "dahlias" : "peonies" }
            #endif
            typing = true
        }
        .task(id: words) {
            try? await Task.sleep(for: .milliseconds(250))
            guard !Task.isCancelled else { return }
            await look()
        }
    }

    @ViewBuilder private var results: some View {
            switch state {
            case .idle: EmptyView()
            case .looking: if found.isEmpty { ProgressView().frame(maxWidth: .infinity).padding(.top, 40) } else { list }
            case .failed(let problem): NILoadFailed(message: problem) { Task { await look() } }
            case .done:
                if found.isEmpty { nothing } else { list }
            }
    }

    private var asked: String { words.trimmingCharacters(in: .whitespaces) }

    private var nothing: some View {
        VStack(spacing: 4) {
            Text("Nothing with “\(asked)”").ni(.title).multilineTextAlignment(.center)
            Text("Not in mail, meetings, files, people or to-dos.").ni(.sub).foregroundStyle(NI.quiet).multilineTextAlignment(.center).frame(maxWidth: 260)
            Button { Task { _ = await AskAnywhere.shared.send("Find \(asked)", context: "The person searched the app for “\(asked)” and nothing came up.") } } label: {
                HStack(spacing: 14) {
                    iOSAgentOrb(status: .resting, size: 28).frame(width: 34, height: 34)
                    Text("Ask \(needs.agentName ?? "your agent") to find \(asked)").ni(.bodyStrong).multilineTextAlignment(.leading)
                    Spacer(minLength: 0)
                }
                .padding(.horizontal, 14).padding(.vertical, 14).frame(minHeight: 64)
                .niRaised(RoundedRectangle(cornerRadius: 24, style: .continuous))
            }
            .buttonStyle(.niPress)
            .padding(.top, 26)
        }
        .foregroundStyle(NI.foreground)
        .padding(.top, 150)
    }

    @ViewBuilder private var list: some View {
        NIListHead("Found in", count: found.count)
        ForEach(found) { hit in
            Button { if let route = hit.route { AppRouter.shared.open(route) } } label: {
                NIRow(title: hit.title, detail: Text(hit.detail), lead: { if let icon = hit.icon { NIIcon(icon, size: 21).foregroundStyle(NI.foreground) } else { NISectionIcon(hit.section, size: 21) } }) { if hit.route != nil { NIChevron() } }
            }
            .buttonStyle(.niPress)
            .disabled(hit.route == nil)
        }
    }

    private func look() async {
        let query = words.trimmingCharacters(in: .whitespaces)
        guard query.count > 1 else { found = []; state = .idle; return }
        state = .looking
        do {
            let data = try await AppAPI.data("GET", "/api/account/search", query: ["q": query])
            guard !Task.isCancelled else { return }
            let results = (try JSONSerialization.jsonObject(with: data) as? [String: Any])?["results"] as? [String: [[String: Any]]] ?? [:]
            found = results.flatMap { kind, rows in rows.compactMap { Self.hit(kind, $0) } }.sorted { $0.score > $1.score }
            state = .done
        } catch {
            guard !Task.isCancelled, !(error is CancellationError), (error as? URLError)?.code != .cancelled else { return }
            state = .failed(AppAPI.words(error))
        }
    }

    private static func hit(_ kind: String, _ row: [String: Any]) -> Hit? {
        let inner = row["capture"] as? [String: Any] ?? row["contact"] as? [String: Any] ?? row["company"] as? [String: Any] ?? row
        guard let id = inner["id"] as? String,
              let title = [inner["title"], inner["full_name"], inner["name"]].compactMap({ $0 as? String }).first(where: { !$0.isEmpty }) else { return nil }
        func words(_ keys: String...) -> String? { keys.compactMap { inner[$0] as? String }.first { !$0.isEmpty } }
        let made: (String, NISection, AppRoute?)
        switch kind {
        case "action": made = (words("status") ?? "To do", .tasks, UUID(uuidString: id).map { .todo(.action(id: $0)) })
        case "capture": made = ("Capture", .tasks, UUID(uuidString: id).map { .captures(.capture(id: $0)) })
        case "contact": made = (words("company_name", "job_title", "email") ?? "Contact", .contacts, .people(.person(id: id)))
        case "company": made = (words("domain", "industry") ?? "Company", .contacts, .people(.company(id: id)))
        case "deal": made = (words("status") ?? "Deal", .contacts, .deals(.deal(id: id)))
        case "document": made = ("Document", .drive, .drive(.document(id: id)))
        case "spreadsheet": made = ("Spreadsheet", .drive, .drive(.spreadsheet(id: id, title: title)))
        case "attachment": made = ("File", .drive, .drive(.file(id: id)))
        case "email_thread": made = ("Email", .mail, .mail(.thread(id: id, account: nil)))
        case "calendar_event": made = (AppAPI.date(inner["start"] as? String)?.formatted(date: .abbreviated, time: .shortened) ?? "Calendar", .calendar,
                                       AppAPI.date(inner["start"] as? String).map { .calendar(.event(id: id, on: $0)) })
        case "conversation": made = ("Earlier chat", .home, UUID(uuidString: id).map { .earlierChat(id: $0, title: title) })
        case "team_chat_message": made = (words("place") ?? "Team chat", .teamChat, (inner["channelId"] as? String).map { .team(.channel(id: $0, focus: id)) })
        case "team_chat_channel": made = ("Team chat", .teamChat, .team(.channel(id: id, focus: nil)))
        case "agent": made = (words("description") ?? "Agent", .agents, nil)
        default: made = (kind.replacingOccurrences(of: "_", with: " ").capitalized + ", on the computer", .home, nil)
        }
        return Hit(id: "\(kind):\(id)", title: title, detail: made.0, section: made.1, icon: ["capture": "audio-lines", "conversation": "message-circle"][kind], route: made.2, score: row["score"] as? Double ?? 0)
    }
}
