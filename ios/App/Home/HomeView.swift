import SwiftUI

/// Home: one conversation with the agent. What needs the person is at the top of today, and a call
/// happens right here, over the words.
struct HomeView: View {
    @ObservedObject private var chat = ChatSessionStore.shared.general
    @ObservedObject private var call = AgentCall.shared
    @ObservedObject private var account = SupabaseManager.shared
    @ObservedObject private var cards = CardActions.shared
    @ObservedObject private var first = FirstTalk.shared

    var body: some View {
        NIPageFrame(leading: first.isOn && call.isOn ? .none : .menu, ask: NIAsk(placeholder: chat.justChanged && !call.isOn ? "What else should change?" : "Message", reply: chat.replying, chat: chat), tabs: !first.isOn) {
            if first.isOn, call.isOn {
                EmptyView()
            } else if let since = call.startedAt {
                // In the middle, clear of the two buttons beside it at any text size.
                TalkClock(since: since).lineLimit(1).minimumScaleFactor(0.5).padding(.horizontal, 44)
            } else if NIBar.used == .agent, !first.isOn {
                DayButton(inBar: true)
            } else {
                Button { AppRouter.shared.open(.agents(.mine)) } label: {
                    AgentNowFace(size: 40).frame(width: 52, height: 48)
                }
                .buttonStyle(.niPress)
                .accessibilityLabel("Your agent")
            }
        } trailing: {
            if first.isOn { if !call.isOn { Button("Skip") { first.finish() }.font(.ni(15, .medium)).foregroundStyle(NI.foreground).frame(minWidth: 44, minHeight: 44).buttonStyle(.niPress) } }
            else {
                NISearchAndMe(name: account.personName)
            }
        } content: {
            Conversation(chat: chat, today: true)
                .safeAreaInset(edge: .top, spacing: 0) {
                    // The day stays in sight while the words go by. A talk has its clock instead.
                    if NIBar.used == .lists, !first.isOn, !call.isOn { DayButton(inBar: false) }
                }
        }
    }
}

/// The agent as it is at this moment: in the top bar of Home, or in the bottom bar.
struct AgentNowFace: View {
    let size: CGFloat
    /// A number beside it says how many things need the person, where its own dot would be.
    var counted = false
    @ObservedObject private var chat = ChatSessionStore.shared.general
    @ObservedObject private var needs = NeedsYou.shared
    @ObservedObject private var first = FirstTalk.shared
    @ObservedObject private var drafts = AskDrafts.shared

    var body: some View { iOSAgentOrb(status: face, size: size, kept: counted) }

    private var face: iOSAgentOrb.Status {
        if first.isOn { return chat.isProcessing ? .working : .resting }
        if drafts.dictating { return .listening }
        if chat.isProcessing { return .working }
        if chat.lastError != nil { return .failed }
        return needs.count > 0 && !counted ? .needs : .resting
    }
}

/// A conversation: words and cards, newest at the bottom, where it opens.
struct Conversation: View {
    @ObservedObject var chat: iOSEveChatViewModel
    /// Home's: today starts with what needs the person, and it shows talks and what waits for a signal.
    var today = false
    @ObservedObject private var call = AgentCall.shared
    @ObservedObject private var drafts = WaitingDrafts.shared
    @ObservedObject private var signal = Signal.shared
    @ObservedObject private var outbox = Outbox.shared
    @StateObject private var empty = EmptySpaceCheck()
    @ObservedObject private var space = WorkspaceService.shared
    @ObservedObject private var first = FirstTalk.shared
    @StateObject private var hold = ChatHold()

    private var split: Int {
        guard today else { return 0 }
        return chat.messages.firstIndex { Calendar.current.isDateInToday($0.timestamp) } ?? chat.messages.count
    }

    /// The design's pages of cards start with the question.
    private var onlyCards: Bool {
        #if DEBUG
        PreviewServer.value("-previewPage")?.hasPrefix("PhCard") == true
        #else
        false
        #endif
    }

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView {
                VStack(alignment: .leading, spacing: 8) {
                    if chat.isLoadingThread, chat.messages.isEmpty { if today { ProgressView().frame(maxWidth: .infinity).padding(.vertical, 12) } else { ChatOpening() } }
                    lines(Array(chat.messages[..<split]))
                    if today {
                        if first.isOn { AgentWords { Text(first.spoke ? first.spokenHello : first.typedHello).ni(.body) } } else if empty.isEmpty, chat.messages.isEmpty { EmptySpace() } else if !onlyCards { TodayStart() }
                    }
                    lines(Array(chat.messages[split...]))
                    tail
                    }
                .padding(.horizontal, 20)
                .padding(.top, 6)
                // Clear of the orb during a call.
                .padding(.bottom, call.isOn ? 34 : 12)
                .frame(maxWidth: .infinity, alignment: .leading)
                Color.clear.frame(height: 1).id("end")
            }
            .task(id: "\(space.workspaceId?.uuidString ?? "")\(chat.messages.isEmpty)") { if today { await empty.look(messages: chat.messages.count) } }
            .defaultScrollAnchor(today && split == chat.messages.count && !call.isOn ? .top : .bottom)
            .defaultScrollAnchor(.top, for: .alignment)
            .scrollIndicators(.hidden)
            .scrollDismissesKeyboard(.interactively)
            .onChange(of: chat.messages.count) { withAnimation(.easeOut(duration: 0.25)) { proxy.scrollTo("end", anchor: .bottom) } }
            .onChange(of: chat.streamingContent) { proxy.scrollTo("end", anchor: .bottom) }
            .onChange(of: chat.inputRequests.count) { withAnimation(.easeOut(duration: 0.25)) { proxy.scrollTo("end", anchor: .bottom) } }
            .onChange(of: call.hearing) { proxy.scrollTo("end", anchor: .bottom) }
            // The waiting emails are read after the words about them are up.
            .onChange(of: drafts.reads) {
                guard let last = chat.messages.last, (chat.pieces[last.id] ?? []).contains(where: { if case .card(.drafts) = $0 { true } else { false } }) else { return }
                withAnimation(.easeOut(duration: 0.25)) { proxy.scrollTo("end", anchor: .bottom) }
            }
            .onChange(of: hold.going) { _, spot in
                guard let spot else { return }
                hold.going = nil
                withAnimation(.easeOut(duration: 0.3)) { proxy.scrollTo(spot, anchor: .center) }
            }
            // The message being answered stays in sight, over the keyboard.
            .task(id: chat.replying) {
                guard let reply = chat.replying, let spot = ChatHold.spot(of: reply, in: chat) else { return }
                try? await Task.sleep(for: .milliseconds(400))
                if !Task.isCancelled { withAnimation(.easeOut(duration: 0.25)) { proxy.scrollTo(spot, anchor: .bottom) } }
            }
            // Under the last message: the line that says what an emoji is taken for.
            .onChange(of: chat.answering) { _, spot in if spot != nil { withAnimation(.easeOut(duration: 0.25)) { proxy.scrollTo("end", anchor: .bottom) } } }
            .sheet(item: $hold.held) { ChatHoldSheet(held: $0, chat: chat) }
            .task { await TakeBackServer.shared.look() }
            .onDisappear { ReadAloud.shared.stop() }
            #if DEBUG
            .task { await hold.showPreview(chat) }
            #endif
            .task(id: call.isOn) {
                guard call.isOn else { return }
                // The bar under it has grown by now.
                try? await Task.sleep(for: .milliseconds(300))
                withAnimation(.easeOut(duration: 0.25)) { proxy.scrollTo("end", anchor: .bottom) }
            }
        }
    }

    @ViewBuilder
    private func lines(_ messages: [AgentMessage]) -> some View {
        ForEach(messages) { message in
            MessageView(message: message, asked: message.role == .assistant ? asked(before: message) : nil, chat: chat, hold: hold)
            ForEach(talks(after: message)) { TalkFold(talk: $0) }
        }
    }

    /// What the person said last before this answer.
    private func asked(before message: AgentMessage) -> String? {
        guard let at = chat.messages.firstIndex(where: { $0.id == message.id }) else { return nil }
        return chat.messages[..<at].last { $0.role == .user }?.content
    }

    private func talks(after message: AgentMessage) -> [PastTalk] {
        today ? call.past.filter { $0.after == message.id } : []
    }

    private var waits: String {
        switch (outbox.hasReactions, outbox.mine.contains { $0.reply != nil }) {
        case (true, true): "Your reaction and your reply go out when you’re back."
        case (true, false): "Your reaction goes out when you’re back."
        case (false, true): "Your reply goes out when you’re back."
        case (false, false): "You can still record, and read what’s here. The rest goes out when you’re back."
        }
    }

    /// Everything under the last message: the reply being written, a question, the person's words as they say them.
    @ViewBuilder private var tail: some View {
        if !chat.streamingPieces.isEmpty || !(chat.streamingContent ?? "").isEmpty {
            PiecesView(pieces: chat.streamingPieces.isEmpty ? [.text(chat.streamingContent ?? "")] : chat.streamingPieces)
        } else if chat.isProcessing {
            HStack(spacing: 8) {
                if !call.isOn { iOSAgentOrb(status: .working, size: 20) }
                Text(chat.streamingToolCalls.last.map { ToolWords.doing($0.toolName) } ?? "On it").ni(.sub).foregroundStyle(NI.quiet)
            }
            .padding(.top, 6)
        }
        ForEach(chat.inputRequests) { AskedQuestion(request: $0, chat: chat) }
        if let problem = chat.lastError, signal.online {
            HStack(spacing: 12) {
                NIIcon("triangle-alert", size: 20).foregroundStyle(NI.Ink.amber)
                VStack(alignment: .leading, spacing: 0) {
                    Text(chat.unopened == nil ? "I couldn’t answer that" : "This chat didn’t open").ni(.head)
                    Text(problem).ni(.small).foregroundStyle(NI.quiet)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                Button("Try again") { chat.retryLastMessage() }.buttonStyle(.niSmall())
            }
            .foregroundStyle(NI.foreground)
            .padding(.vertical, 12)
            .padding(.horizontal, 14)
            .background(NI.muted, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
            .padding(.top, 4)
        }
        if today, !signal.online {
            NIFold(icon: "cloud-off", title: "No signal", detail: waits)
                .padding(.top, 4)
        }
        if today {
            ForEach(outbox.mine) { WaitingMessage(waiting: $0) }
        }
        if today, first.isOn { FirstTalkTail(chat: chat) }
        if call.isOn {
            if !call.hearing.isEmpty {
                HStack { Spacer(minLength: 40); MyWords(text: call.hearing) }
            }
            if let deaf = call.deaf { DeafCard(why: deaf) }
            else if call.hearing.isEmpty, call.phase == .listening, !call.muted, !first.isOn { CallHints(chat: chat) }
        }
    }
}

/// A good morning with how much needs the person, those things, and when they are next expected.
/// Written on the phone from what the server says; nothing here is the agent's own words.
struct TodayStart: View {
    @ObservedObject private var needs = NeedsYou.shared
    @ObservedObject private var account = SupabaseManager.shared
    @StateObject private var next = NextUp()

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            AgentWords { Text(greeting).ni(.body) }
            if !needs.items.isEmpty {
                NICardFrame(vertical: 4) {
                    ForEach(Array(needs.items.prefix(4).enumerated()), id: \.element.id) { index, item in
                        Button { AppRouter.shared.open(.todo(.needs(id: item.id))) } label: {
                            NIRow(title: item.title, detail: Text(item.detail ?? item.status), minHeight: 72,
                                  line: index < min(needs.items.count, 4) - 1, lead: { NISectionIcon(item.section, size: 22) }) { NIChevron() }
                        }
                        .buttonStyle(.niPress)
                    }
                }
                .padding(.top, 4)
                if needs.items.count > 4 {
                    Button { AppRouter.shared.go(to: .todo) } label: {
                        Text("See all \(needs.items.count)").ni(.sub).foregroundStyle(NI.selectedInk).frame(minHeight: 44)
                    }
                    .buttonStyle(.niPress)
                }
            }
            if let line = next.line { AgentWords { Text(line).ni(.body) }.padding(.top, 4) }
        }
        .task { await next.load() }
    }

    private var greeting: String {
        let hour = Calendar.current.component(.hour, from: .now)
        let hello = hour < 12 ? "Morning" : hour < 18 ? "Afternoon" : "Evening"
        let name = account.personName.split(separator: " ").first.map { ", \($0)" } ?? ""
        let much: String
        if !needs.loaded { much = needs.problem == nil ? "" : " I couldn’t check what needs you." }
        else if needs.count == 0 { much = " Nothing needs you." }
        else {
            much = " " + AgentsRules.needYou(needs.count) + "."
        }
        return "\(hello)\(name).\(much)"
    }
}

/// The next thing in the person's calendar today.
@MainActor
final class NextUp: ObservableObject {
    @Published private(set) var line: String?

    private struct Answer: Decodable {
        struct Event: Decodable {
            let title: String?
            let start: String?
            let end: String?
            let isAllDay: Bool?
            let status: String?
            let myResponse: String?
        }
        let events: [Event]
    }

    func load() async {
        guard let workspace = AppAPI.workspace else { return }
        let now = Date()
        let end = Calendar.current.startOfDay(for: now).addingTimeInterval(86_400)
        guard let answer: Answer = try? await AppAPI.call("GET", "/api/calendar/events", query: [
            "timeMin": now.formatted(.iso8601), "timeMax": end.formatted(.iso8601), "workspaceId": workspace.uuidString.lowercased(),
        ]) else { return line = nil }
        let events = answer.events.filter { $0.isAllDay != true && $0.status != "cancelled" && $0.myResponse != "declined" }
            .compactMap { event in AppAPI.date(event.start).map { (event.title ?? "something", $0, AppAPI.date(event.end) ?? $0) } }
            .sorted { $0.1 < $1.1 }
        if let on = events.first(where: { $0.1 <= now && $0.2 > now }) {
            line = "You’re in “\(on.0)” until \(on.2.formatted(date: .omitted, time: .shortened))."
        } else if let next = events.first(where: { $0.1 > now }) {
            line = "You’re free until \(next.1.formatted(date: .omitted, time: .shortened)), when you have “\(next.0)”."
        } else { line = nil }
    }
}

/// What can be said now, as quotes. A press says it.
private struct CallHints: View {
    @ObservedObject var chat: iOSEveChatViewModel
    @ObservedObject private var needs = NeedsYou.shared
    @ObservedObject private var actions = CardActions.shared
    @ObservedObject private var drafts = WaitingDrafts.shared
    /// Saying "send it" would be enough for the message on the screen.
    @State private var byVoice = false

    private var hints: [String] {
        if chat.waitingDraft != nil {
            // Not offered where it wouldn’t be enough.
            return (byVoice ? ["Send it"] : []) + ["Read it to me", "Shorter"]
        }
        if !chat.inputRequests.isEmpty { return Array(chat.inputRequests[0].choices.prefix(3)) }
        // The card on the screen: what the last answer put up.
        if let last = chat.messages.last, last.role == .assistant, let card = chat.pieces[last.id]?.reversed().lazy.compactMap({ if case .card(let card) = $0 { card } else { nil } }).first {
            let about: [String] = switch card { case .record(let one): CardTalk.hints(for: one); case .list(let list): CardTalk.hints(for: list); default: [] }
            if !about.isEmpty { return about }
        }
        return needs.count > 0 ? ["What needs me?", "Take a note"] : ["What’s today?", "Take a note"]
    }

    var body: some View {
        FlowRow(spacing: 8) {
            ForEach(hints, id: \.self) { hint in NIHint(text: "“\(hint)”") { AgentCall.shared.pressed(hint) } }
        }
        .padding(.top, 4)
        .task(id: chat.waitingDraft.map(actions.shown)) {
            byVoice = false
            guard let draft = chat.waitingDraft else { return }
            let needsPress = await actions.needsPress(draft) != nil
            if !Task.isCancelled { byVoice = !needsPress }
        }
        .accessibilityLabel("Things you can say")
    }
}

/// A row that goes on to the next line, held to the right edge.
struct FlowRow: Layout {
    var spacing: CGFloat = 8

    private func rows(_ width: CGFloat, _ subviews: Subviews) -> [[(Int, CGSize)]] {
        var rows: [[(Int, CGSize)]] = [[]]
        var used: CGFloat = 0
        for (index, view) in subviews.enumerated() {
            let size = view.sizeThatFits(ProposedViewSize(width: width, height: nil))
            if used + size.width > width, !rows[rows.count - 1].isEmpty { rows.append([]); used = 0 }
            rows[rows.count - 1].append((index, size))
            used += size.width + spacing
        }
        return rows
    }

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width = proposal.width ?? 320
        let rows = rows(width, subviews)
        let height = rows.reduce(0) { $0 + ($1.map(\.1.height).max() ?? 0) } + spacing * CGFloat(max(0, rows.count - 1))
        return CGSize(width: width, height: height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var y = bounds.minY
        for row in rows(bounds.width, subviews) {
            var x = bounds.maxX - row.reduce(0) { $0 + $1.1.width } - spacing * CGFloat(max(0, row.count - 1))
            for (index, size) in row {
                subviews[index].place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(size))
                x += size.width + spacing
            }
            y += (row.map(\.1.height).max() ?? 0) + spacing
        }
    }
}

/// The microphone is off, or speech can't be read here: typing works, and the agent still speaks.
private struct DeafCard: View {
    let why: String

    var body: some View {
        AgentWords { Text(why).ni(.body) }
        NICardFrame {
            HStack(spacing: 8) {
                Button("Type instead") { AgentCall.shared.stop() }.buttonStyle(.niCard(.second))
                Button("Open Settings") { UIApplication.shared.open(URL(string: UIApplication.openSettingsURLString)!) }.buttonStyle(.niCard(.primary))
            }
        }
        .padding(.top, 4)
    }
}

/// A talk that is over: one line, with what came of it under it.
private struct TalkFold: View {
    let talk: PastTalk

    var body: some View {
        let minutes = max(1, Int((talk.endedAt.timeIntervalSince(talk.startedAt) / 60).rounded()))
        NIFold(icon: "audio-lines", title: "You talked for \(minutes) \(minutes == 1 ? "minute" : "minutes")",
               detail: "\(talk.startedAt.formatted(date: .omitted, time: .shortened)) to \(talk.endedAt.formatted(date: .omitted, time: .shortened))")
            .padding(.top, 4)
        if !talk.done.isEmpty {
            NICardFrame {
                VStack(alignment: .leading, spacing: 14) {
                    ForEach(Array(talk.done.enumerated()), id: \.offset) { _, line in
                        HStack(alignment: .top, spacing: 13) {
                            NIIcon("check", size: 20).foregroundStyle(NI.Ink.green)
                            Text(line).ni(.body)
                        }
                    }
                }
            }
            .padding(.top, 4)
        }
    }
}

/// The shape of a conversation, while it comes.
private struct ChatOpening: View {
    @Environment(\.accessibilityReduceMotion) private var still
    @State private var bright = false

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            words([1], mine: true)
            words([0.96, 0.7], mine: false)
            words([1], mine: true)
            words([0.9, 0.98, 0.44], mine: false)
        }
        .opacity(bright ? 1 : 0.55)
        .onAppear { if !still { withAnimation(.easeInOut(duration: 1.3).repeatForever(autoreverses: true)) { bright = true } } }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Opening the chat")
    }

    private func words(_ lines: [CGFloat], mine: Bool) -> some View {
        let width: CGFloat = mine ? 150 : 232
        return VStack(alignment: .leading, spacing: 6) {
            ForEach(Array(lines.enumerated()), id: \.offset) { _, part in Capsule().fill(NI.tintActive).frame(width: width * part, height: 12) }
        }
        .frame(width: width, alignment: .leading)
        .padding(.horizontal, 16)
        .padding(.vertical, 16)
        .background(mine ? NI.ownWords : NI.muted, in: NIBubbleShape(mine: mine))
        .frame(maxWidth: .infinity, alignment: mine ? .trailing : .leading)
    }
}

/// A long answer, to read, copy or share.
struct AnswerPage: View {
    let answer: LongAnswer
    let at: Date
    @ObservedObject private var needs = NeedsYou.shared

    private var whole: String { ChatReplyText.strippingComments([answer.opening, answer.rest].compactMap(\.self).joined(separator: "\n\n")) }

    var body: some View {
        NIPageFrame(leading: .back, ask: NIAsk(placeholder: "Ask, or change it", context: "The person is reading your answer titled “\(answer.title)”, given \(at.formatted(date: .abbreviated, time: .shortened)).")) {
            EmptyView()
        } trailing: {
            NIRoundButton(icon: "copy", label: "Copy") { UIPasteboard.general.string = whole; Toasts.shared.show("Copied") }
            ShareLink(item: "\(answer.title)\n\n\(whole)") {
                NIIcon("share", size: 21).foregroundStyle(NI.foreground).frame(width: 44, height: 44).niRaised(Circle())
            }
            .buttonStyle(.niPress)
            .accessibilityLabel("Share")
        } content: {
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    Text(answer.title).ni(.big).accessibilityAddTraits(.isHeader)
                    Text("\(needs.agentName ?? "Your agent") wrote this \(when)").ni(.sub).foregroundStyle(NI.quiet).padding(.top, 4).padding(.bottom, 22)
                    ReplyWords(text: ChatReplyText.strippingComments(answer.rest), lead: true)
                }
                .foregroundStyle(NI.foreground)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 20)
                .padding(.vertical, 10)
            }
            .scrollIndicators(.hidden)
        }
    }

    private var when: String {
        if Calendar.current.isDateInToday(at) { return "today" }
        if Calendar.current.isDateInYesterday(at) { return "yesterday" }
        return "on " + at.formatted(.dateTime.month(.wide).day())
    }
}

/// A chat from before, by itself. It can be gone on with. Without an id it is a new one.
struct EarlierChatPage: View {
    var id: UUID?
    var title = "New chat"
    @StateObject private var chat = iOSEveChatViewModel()
    @ObservedObject private var cards = CardActions.shared

    var body: some View {
        NIPageFrame(leading: .back, ask: NIAsk(placeholder: !chat.inputRequests.isEmpty ? "Or say it your way" : chat.justChanged ? "What else should change?" : "Message",
                                                context: (id ?? chat.currentSessionId).map { "The person has the earlier chat “\(title)” (conversation \($0.uuidString.lowercased())) open." }, submit: { words in
            do { try await chat.say(words, about: ChatTray.shared.context(nil), files: ChatTray.shared.ready, reply: chat.replying); return true }
            catch { Toasts.shared.show(AppAPI.words(error)); return false }
        }, takesFiles: true, reply: chat.replying, chat: chat)) { NIBarTitle(title) } trailing: { EmptyView() } content: {
            if id == nil, chat.messages.isEmpty {
                VStack(spacing: 20) {
                    iOSAgentOrb(status: .resting, size: 56).accessibilityHidden(true)
                    Text("What do you need?").ni(.title).foregroundStyle(NI.foreground)
                    Spacer()
                }
                .padding(.top, 150)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else { Conversation(chat: chat) }
        }
        .task {
            #if DEBUG
            if PreviewServer.on, let page = PreviewServer.value("-previewPage") { return chat.showPreview(page) }
            #endif
            if let id, chat.currentSessionId == nil { await chat.loadSession(id) }
        }
    }
}
