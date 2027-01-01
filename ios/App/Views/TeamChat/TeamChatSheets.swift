import SwiftUI

struct TeamChatSheetTitle: View {
    let text: String
    var body: some View { Text(text).font(.ni(20, .semibold)).padding(.top, 4).padding(.bottom, 8).accessibilityAddTraits(.isHeader) }
}

// MARK: - A message, held

/// The one sheet of a held message: the message, five reactions, and what you can do with it.
struct TeamChatHoldSheet: View {
    enum Step: String, Identifiable { case what, emoji; var id: String { rawValue } }
    struct Action { let icon: String; let title: String; let run: () -> Void }

    @State var step: Step
    let author: String
    let message: TeamChatMessage
    let member: TeamChatMember?
    let reacts: Bool
    let actions: [Action]
    let react: (String) -> Void
    @Environment(\.dismiss) private var dismiss

    private static let quick = ["👍", "❤️", "😂", "🎉", "🙏"]
    static let all = ["👍", "❤️", "😂", "🎉", "👀", "✅", "🙏", "🔥", "💯", "😊", "😮", "😢", "👏", "🙌", "💪", "🤔", "😅", "🚚", "⭐️", "💡", "📌", "⚡️", "☕️", "🌷"]

    var body: some View {
        NISheet {
            switch step {
            case .what:
                quote
                if reacts {
                    HStack(spacing: 0) {
                        ForEach(Self.quick, id: \.self) { face($0); Spacer(minLength: 0) }
                        Button { step = .emoji } label: { NIIcon("smile-plus", size: 22).frame(width: 52, height: 52).background(NI.tintHover, in: Circle()) }
                            .buttonStyle(.niPress).accessibilityLabel("More reactions")
                    }
                    .padding(.bottom, 6)
                }
                ForEach(actions, id: \.title) { action in
                    NISheetRow(icon: action.icon, title: action.title) {
                        dismiss()
                        // One sheet or question can be up at a time.
                        Task { try? await Task.sleep(for: .milliseconds(350)); action.run() }
                    }
                }
            case .emoji:
                TeamChatSheetTitle(text: "React")
                LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 0), count: 6), spacing: 10) {
                    ForEach(Self.all, id: \.self) { face($0) }
                }
                .padding(.top, 6)
            }
        }
    }

    private var quote: some View {
        HStack(alignment: .top, spacing: 14) {
            TeamChatAvatar(member: member, agent: message.isAgent, size: 36)
            VStack(alignment: .leading, spacing: 0) {
                HStack(alignment: .firstTextBaseline, spacing: 7) {
                    Text(author).font(.ni(15, .semibold)).lineLimit(1)
                    Text(TeamChatFormat.messageTime(message.createdAt)).ni(.caption).foregroundStyle(NI.quiet)
                }
                Text(message.isCall ? "A call" : message.body.isEmpty ? message.attachments.first?.name ?? "" : message.body).ni(.body).lineLimit(3)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.horizontal, 14).padding(.vertical, 13)
        .background(NI.muted, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
        .padding(.horizontal, -6)
        .padding(.bottom, 12)
        .accessibilityElement(children: .combine)
    }

    private func face(_ emoji: String) -> some View {
        Button { react(emoji); dismiss() } label: {
            Text(emoji).font(.system(size: 25)).frame(width: 52, height: 52).background(NI.tintHover, in: Circle())
        }
        .buttonStyle(.niPress)
    }
}

/// An emoji for the message being written.
struct TeamChatEmojiSheet: View {
    let pick: (String) -> Void
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NISheet {
            TeamChatSheetTitle(text: "Add an emoji")
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 0), count: 6), spacing: 10) {
                ForEach(TeamChatHoldSheet.all, id: \.self) { emoji in
                    Button { pick(emoji); dismiss() } label: {
                        Text(emoji).font(.system(size: 25)).frame(width: 52, height: 52).background(NI.tintHover, in: Circle())
                    }
                    .buttonStyle(.niPress)
                }
            }
            .padding(.top, 6)
        }
    }
}

/// A message as a to-do for the person, tied to the message it came from.
@MainActor
enum TeamChatTodo {
    static func make(from message: TeamChatMessage, me: String?) {
        struct Made: Decodable { let action: One; struct One: Decodable { let id: String } }
        var body: [String: Any] = ["title": title(message.body), "about": ["type": "team_chat_message", "id": message.id]]
        if let me { body["assignee_id"] = me }
        Task {
            do {
                let made: Made = try await AppAPI.call("POST", "/api/account/actions", body: body)
                Toasts.shared.show("It’s on your list.") {
                    do {
                        let _: AppAPI.Done = try await AppAPI.call("PATCH", "/api/account/actions/\(AppAPI.segment(made.action.id))", body: ["confirmation": "dismissed"])
                    } catch { Toasts.shared.show(AppAPI.words(error)) }
                }
            } catch { Toasts.shared.show(AppAPI.words(error)) }
        }
    }

    /// Its first line, short enough for a list.
    nonisolated static func title(_ body: String) -> String {
        let first = body.split(whereSeparator: \.isNewline).first.map(String.init) ?? body
        return first.count <= 140 ? first : first.prefix(139).trimmingCharacters(in: .whitespaces) + "…"
    }
}

// MARK: - The bell

struct TeamChatBellSheet: View {
    let channel: TeamChatChannel
    @ObservedObject var store: TeamChatStore
    @Environment(\.dismiss) private var dismiss

    static func words(_ level: TeamChatNotifyLevel) -> String {
        switch level {
        case .all: "Every message"
        case .mentions: "When someone mentions you"
        case .muted: "Never"
        }
    }

    static func short(_ level: TeamChatNotifyLevel) -> String {
        switch level {
        case .all: "Every message"
        case .mentions: "Mentions"
        case .muted: "Never"
        }
    }

    private func detail(_ level: TeamChatNotifyLevel) -> String? {
        switch level {
        case .all: nil
        case .mentions: "And when \(store.agentName) needs you there"
        case .muted: "It waits until you look"
        }
    }

    var body: some View {
        NISheet {
            TeamChatSheetTitle(text: "When should \(store.name(of: channel)) tell you?")
            ForEach(TeamChatNotifyLevel.allCases, id: \.self) { level in
                Button {
                    Task { await store.setNotify(channelId: channel.id, level: level) }
                    dismiss()
                } label: {
                    NIRow(title: Self.words(level), detail: detail(level).map(Text.init), trail: {
                        if channel.notify == level { NIIcon("check", size: 20).foregroundStyle(NI.foreground) }
                    })
                }
                .buttonStyle(.niPress)
                .accessibilityAddTraits(channel.notify == level ? .isSelected : [])
            }
        }
    }
}

// MARK: - A new channel, and its name and topic later

struct TeamChatNewChannelSheet: View {
    @ObservedObject var store: TeamChatStore
    let open: (String) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @State private var topic = ""
    @State private var working = false
    @State private var problem: String?

    var body: some View {
        NISheet {
            TeamChatSheetTitle(text: "Make a channel")
            NIField(label: "Name", text: $name).textInputAutocapitalization(.never).autocorrectionDisabled()
            if let problem { Text(problem).ni(.small).foregroundStyle(NI.Ink.red).padding(.top, 8) }
            NIField(label: "What it’s for, if you like", text: $topic, prompt: "Flowers for Easter").padding(.top, 14)
            Button("Make it", action: make).buttonStyle(.niPrimary).disabled(working || name.trimmingCharacters(in: .whitespaces).isEmpty).padding(.top, 18)
        }
        #if DEBUG
        .task {
            guard PreviewServer.value("-previewPage") == "PhNewChan" else { return }
            name = "deliveries"
            make()
        }
        #endif
    }

    private func make() {
        let checked = TeamChatChannelWords.check(name: name, topic: topic, others: store.channels)
        guard case .success(let words) = checked else { return problem = checked.problem }
        working = true
        Task {
            do {
                let id = try await store.createChannel(name: words.name, topic: words.topic)
                dismiss()
                // One page or sheet moves at a time.
                try? await Task.sleep(for: .milliseconds(350))
                open(id)
            } catch { problem = TeamChatChannelWords.refused(error, name: words.name) }
            working = false
        }
    }
}

struct TeamChatEditSheet: View {
    let channel: TeamChatChannel
    @ObservedObject var store: TeamChatStore
    @Environment(\.dismiss) private var dismiss
    @State private var name: String
    @State private var topic: String
    @State private var working = false
    @State private var problem: String?

    init(channel: TeamChatChannel, store: TeamChatStore) {
        self.channel = channel
        self.store = store
        _name = State(initialValue: channel.name ?? "")
        _topic = State(initialValue: channel.topic ?? "")
    }

    var body: some View {
        NISheet {
            TeamChatSheetTitle(text: "Name and topic")
            NIField(label: "Name", text: $name).textInputAutocapitalization(.never).autocorrectionDisabled()
            if let problem { Text(problem).ni(.small).foregroundStyle(NI.Ink.red).padding(.top, 8) }
            NIField(label: "Topic", text: $topic).padding(.top, 14)
            Button("Save", action: save).buttonStyle(.niPrimary).disabled(working || name.trimmingCharacters(in: .whitespaces).isEmpty).padding(.top, 18)
        }
    }

    private func save() {
        let checked = TeamChatChannelWords.check(name: name, topic: topic, others: store.channels.filter { $0.id != channel.id })
        guard case .success(let words) = checked else { return problem = checked.problem }
        working = true
        Task {
            do {
                try await store.editChannel(id: channel.id, name: words.name, topic: words.topic)
                dismiss()
                Toasts.shared.show("Saved")
            } catch { problem = TeamChatChannelWords.refused(error, name: words.name) }
            working = false
        }
    }
}

private extension Result where Success == TeamChatChannelWords, Failure == TeamChatChannelWords.Problem {
    var problem: String? { if case .failure(let p) = self { p.words } else { nil } }
}

private extension TeamChatChannelWords {
    static func refused(_ error: Error, name: String) -> String {
        if case TeamChatAPIError.http(409, _) = error { return Problem.taken(name).words }
        return error.localizedDescription
    }
}

// MARK: - A meeting's notes

/// Picks a meeting: its written notes go with the message as a file everyone in the channel can open.
struct TeamChatNotesSheet: View {
    let pick: (String, Data) -> Void
    @ObservedObject private var notes = NotesService.shared
    @Environment(\.dismiss) private var dismiss
    @State private var loaded = false

    private var meetings: [Note] {
        notes.allNotesForSearch.filter { $0.type == .meeting && !Self.words($0).isEmpty }.prefix(30).map { $0 }
    }

    /// The written notes only: never the word-for-word transcript or the person's private notes.
    private static func words(_ note: Note) -> String {
        [note.aiSummary, note.summary].compactMap { $0?.trimmingCharacters(in: .whitespacesAndNewlines) }.first { !$0.isEmpty } ?? ""
    }

    var body: some View {
        NISheet {
            TeamChatSheetTitle(text: "Which meeting?")
            if meetings.isEmpty {
                if loaded { Text("No meeting has notes yet.").ni(.body).foregroundStyle(NI.quiet).padding(.vertical, 9) }
                else { ProgressView().tint(NI.quiet).frame(maxWidth: .infinity).padding(.vertical, 20) }
            }
            ForEach(meetings) { note in
                Button {
                    let title = note.title.replacingOccurrences(of: "/", with: "-").trimmingCharacters(in: .whitespaces)
                    pick("\(title.isEmpty ? "Notes" : String(title.prefix(80))).md", Data("# \(note.title)\n\n\(note.formattedDate)\n\n\(Self.words(note))\n".utf8))
                    dismiss()
                } label: { NIRow(title: note.title, detail: Text(note.formattedDate)) }
                .buttonStyle(.niPress)
            }
        }
        .task { await notes.fetchAllNotesForSearch(); loaded = true }
    }
}
