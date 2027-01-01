import Combine
import SwiftUI
import UIKit

/// A talk with the agent. It isn't a screen: it sits on whatever page the person is on, the words go
/// into the same conversation as typing, and it keeps going with the phone locked.
@MainActor
final class AgentCall: ObservableObject {
    static let shared = AgentCall()

    enum Phase: Equatable { case off, connecting, listening, thinking, speaking }

    @Published private(set) var phase: Phase = .off
    @Published private(set) var muted = false
    /// The person's words as they say them.
    @Published private(set) var hearing = ""
    /// Why it can't hear, when it can't. Typing works all the same, and it still speaks.
    @Published private(set) var deaf: String?
    @Published private(set) var startedAt: Date?
    /// Talks that are over, for the line each leaves in the conversation.
    @Published private(set) var past: [PastTalk] = PastTalk.load()

    var isOn: Bool { phase != .off }

    private let voice = VoiceEngine()
    private var chat: iOSEveChatViewModel { ChatSessionStore.shared.general }
    private var echo = EchoGuard()
    private var end = TurnEnd()
    private var clock: Task<Void, Never>?
    private var watching: Set<AnyCancellable> = []
    private var stream = SentenceStream()
    /// The reply being said: nil between replies.
    private var reading = false
    /// What the page in front is about, and what the agent was last told of it.
    var page: String?
    private var told: String?
    private var round = UUID()
    private var done: [String] = []
    /// Things the person did by hand or by voice since the agent last heard from them.
    private var news: [String] = []
    private var sending: Task<Void, Never>?
    private var lastHeard = Date()

    private init() {
        voice.onHeard = { [weak self] in self?.heard($0) }
        voice.onSaying = { [weak self] in self?.echo.note($0) }
        voice.onQuiet = { [weak self] in self?.quiet() }
        voice.onDeaf = { [weak self] in self?.deaf = $0 }
    }

    // MARK: - Start and end

    /// - Parameter about: the page it was started from, told to the agent with the first words.
    func start(about: String? = nil, greeting: String? = nil) {
        guard !isOn else { return }
        if iOSRecordingService.shared.hasActiveSession {
            Toasts.shared.show("Stop the recording to talk with your agent.")
            return
        }
        if TeamCallCenter.shared.session != nil {
            Toasts.shared.show("You’re on a call. End it to talk with your agent.")
            return
        }
        page = about
        told = nil
        let mine = UUID()
        round = mine
        phase = .connecting
        muted = false
        deaf = nil
        hearing = ""
        done = []
        startedAt = Date()
        lastHeard = Date()
        end.reset()
        follow()
        Task {
            do { try await voice.listen() }
            catch {
                guard round == mine, isOn else { return }
                deaf = error.localizedDescription
                try? voice.session()
            }
            guard round == mine, phase == .connecting else { return }
            phase = chat.isProcessing ? .thinking : .listening
            run()
            if let greeting { speak([greeting]) }
        }
    }

    /// - Parameter handingOver: a recording or a call with a person takes the microphone.
    func stop(handingOver: Bool = false) {
        guard isOn else { return }
        clock?.cancel()
        watching = []
        voice.close(handingOver: handingOver)
        reading = false
        if let startedAt {
            let talk = PastTalk(id: UUID(), conversation: chat.currentSessionId, after: chat.messages.last?.id, startedAt: startedAt, endedAt: Date(), done: done)
            // A talk nobody said anything in leaves no line.
            if chat.messages.contains(where: { $0.timestamp >= startedAt }) {
                past.append(talk)
                PastTalk.save(past)
            }
        }
        phase = .off
        hearing = ""
        startedAt = nil
        page = nil
        round = UUID()
    }

    /// The person signed out, or went to another space: nothing of this one goes along.
    func forget() {
        stop()
        sending?.cancel()
        news = []
    }

    func toggleMute() {
        muted.toggle()
        voice.mute(muted)
        // Muted in the middle of a sentence: what was said still counts.
        if muted, !spokenWords(hearing).isEmpty { finishTurn() }
    }

    /// Tap on the orb while it speaks: it stops, and listens.
    func interrupt() {
        guard phase == .speaking else { return }
        voice.hush()
        reading = false
        phase = .listening
    }

    /// Something was done: it goes under the talk's line, and the agent hears of it with the next words.
    func note(_ what: String) {
        done.append(what)
        news.append(what)
    }

    /// What it was going to be told, when the words it went with didn't get there.
    func putBack(_ old: [String]) { news = old + news }

    /// Told to the agent with the next words, without a line under the talk.
    func tellLater(_ what: String) { news.append(what) }

    /// The things the agent hasn't been told, once.
    func takeNews() -> [String] {
        defer { news = [] }
        return news
    }

    // MARK: - Hearing

    private func heard(_ words: String) {
        guard isOn, !muted else { return }
        if phase == .speaking {
            // Its own voice, coming back through the microphone, isn't the person. Two words of
            // theirs are enough to stop it; one can be a cough.
            if echo.isEcho(words) || spokenWords(words).count < 2 { return }
            voice.hush()
            reading = false
            phase = .listening
        }
        guard !echo.isEcho(words) else { return }
        lastHeard = Date()
        hearing = words
        end.heard(words)
    }

    private func run() {
        clock?.cancel()
        clock = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: .milliseconds(150))
                guard let self, self.isOn else { return }
                if self.end.isOver() { self.finishTurn() }
                // Five minutes with nothing said: it hangs up rather than listen to an empty room.
                if self.phase == .listening, Date().timeIntervalSince(self.lastHeard) > 300 { self.stop() }
            }
        }
    }

    private func finishTurn() {
        end.reset()
        let before = sending
        sending = Task {
            await before?.value
            let words = await voice.takeTurn().trimmingCharacters(in: .whitespacesAndNewlines)
            hearing = ""
            guard isOn, !Task.isCancelled, !spokenWords(words).isEmpty, !(phase == .speaking && echo.isEcho(words)) else { return }
            await said(words)
        }
    }

    /// The person's words, spoken. "Send it" with a message on the screen presses its button, by the rule
    /// in `SendByVoice`; everything else goes to the agent.
    private func said(_ words: String) async {
        if SendByVoice.means(words), let draft = chat.waitingDraft {
            chat.addLocal(words, from: .user)
            await answer(await CardActions.shared.sendByVoice(draft))
            return
        }
        if meansGoodbye(words) { return stop() }
        if FirstTalk.shared.isOn, spokenWords(words).joined(separator: " ").hasPrefix("skip") { return FirstTalk.shared.finish() }
        await tell(words, spoken: true)
    }

    /// One of the quotes under the last words, pressed: the same as saying it.
    func pressed(_ words: String) {
        voice.hush()
        reading = false
        Task { await said(words) }
    }

    /// Typed during the call: it goes to the agent, and the answer is said out loud all the same.
    func typed(_ words: String, about: String?) async -> Bool {
        page = about
        lastHeard = Date()
        voice.hush()
        reading = false
        return await tell(words, spoken: false)
    }

    @discardableResult
    private func tell(_ words: String, spoken: Bool) async -> Bool {
        phase = .thinking
        // The page is named again only once it is another one.
        let context = ChatTray.shared.context(page == told ? nil : page)
        told = page
        // What was shown to it during the call goes with the words about it.
        for _ in 0..<100 where ChatTray.shared.uploading { try? await Task.sleep(for: .milliseconds(100)) }
        let files = ChatTray.shared.ready
        do {
            try await chat.say(words, spoken: spoken, about: context, files: files)
            ChatTray.shared.sent(files)
            if let problem = chat.lastError, !chat.isProcessing, isOn { speak([problem]) }
            return true
        } catch {
            told = nil
            if isOn { await answer(AppAPI.words(error)) }
            return false
        }
    }

    /// Something the app itself says, in the conversation and out loud.
    private func answer(_ words: String) async {
        chat.addLocal(words, from: .assistant)
        speak([words])
    }

    // MARK: - Speaking

    /// Reads each new reply aloud, a sentence at a time, while it is still being written.
    private func follow() {
        watching = []
        var last: String?
        chat.$streamingContent
            .receive(on: DispatchQueue.main)
            .sink { [weak self] text in
                guard let self, self.isOn else { return }
                if let text, !text.isEmpty {
                    if last == nil || !text.hasPrefix(String((last ?? "").prefix(12))) {
                        self.stream = SentenceStream()
                        self.reading = true
                    }
                    last = text
                    if self.reading { self.speak(self.stream.push(ChatReplyText.strippingComments(text, streaming: true))) }
                } else if let whole = last {
                    last = nil
                    if self.reading { self.speak(self.stream.finish(ChatReplyText.strippingComments(whole))) }
                    self.reading = false
                    if !self.voice.isSpeaking { self.quiet() }
                }
            }
            .store(in: &watching)
        chat.$isProcessing.removeDuplicates()
            .receive(on: DispatchQueue.main)
            .sink { [weak self] working in
                guard let self, self.isOn, self.phase != .connecting else { return }
                if working, self.phase == .listening { self.phase = .thinking }
                if !working, !self.voice.isSpeaking { self.quiet() }
            }
            .store(in: &watching)
        // A recording, or a call with a person, takes the microphone: this talk ends.
        iOSRecordingService.shared.$state.dropFirst()
            .sink { [weak self] _ in Task { @MainActor in if iOSRecordingService.shared.hasActiveSession { self?.stop(handingOver: true) } } }
            .store(in: &watching)
        TeamCallCenter.shared.$session.dropFirst()
            .sink { [weak self] session in if session != nil { self?.stop(handingOver: true) } }
            .store(in: &watching)
    }

    private func speak(_ sentences: [String]) {
        guard isOn, !sentences.isEmpty else { return }
        phase = .speaking
        sentences.forEach(voice.say)
    }

    private func quiet() {
        echo.quiet()
        // Its own words, heard on the way out, aren't the start of the person's.
        if phase == .speaking, !voice.heardSoFar.isEmpty, echo.isEcho(voice.heardSoFar) { voice.forget() }
        guard isOn, phase != .connecting else { return }
        if chat.isProcessing { phase = .thinking } else { phase = .listening; lastHeard = Date() }
    }
}

#if DEBUG
extension AgentCall {
    /// A call as it looks, with no microphone and no server.
    func setPreview(phase: Phase, muted: Bool, deaf: String?, hearing: String = "") {
        self.hearing = hearing
        self.phase = phase
        self.muted = muted
        self.deaf = deaf
        startedAt = Date().addingTimeInterval(-130)
    }

    func setPreview(past talk: PastTalk) { past = [talk] }
}
#endif

/// A talk that is over: one line in the conversation, with what came of it.
struct PastTalk: Identifiable, Codable, Equatable {
    let id: UUID
    let conversation: UUID?
    /// The message it stands after.
    let after: UUID?
    let startedAt: Date
    let endedAt: Date
    let done: [String]

    private static let key = "ni.agent.talks"

    static func load() -> [PastTalk] {
        UserDefaults.standard.data(forKey: key).flatMap { try? JSONDecoder().decode([PastTalk].self, from: $0) } ?? []
    }

    /// The last fifty, on this phone. The words themselves are in the conversation.
    static func save(_ all: [PastTalk]) {
        UserDefaults.standard.set(try? JSONEncoder().encode(all.suffix(50)), forKey: key)
    }
}

/// The orb over the message box, and mute and end beside it.
struct AgentCallBar: View {
    let ask: NIAsk
    var typing: FocusState<Bool>.Binding
    @ObservedObject private var call = AgentCall.shared
    @ObservedObject private var router = AppRouter.shared

    var body: some View {
        VStack(spacing: 12) {
            Button {
                if call.phase == .speaking { call.interrupt() } else if !router.homeShowing { router.go(to: .home) }
            } label: {
                iOSAgentOrb(status: orb, size: 60).frame(width: 64, height: 64)
            }
            .buttonStyle(.niPress)
            .accessibilityLabel(call.phase == .speaking ? "Stop talking" : "Back to the chat")
            .accessibilityValue(state)
            // A line of its own, so it is as far from the orb as from the box, at every text size.
            // Away from the chat the words heard come and go: the place stays theirs, and the orb holds still.
            if quietLine != nil || !router.homeShowing {
                Text(quietLine ?? " ").ni(.caption).foregroundStyle(NI.quiet)
                    .lineLimit(1).truncationMode(.head)
                    // The orb's own frame already leaves a little under it.
                    .padding(.bottom, 3)
                    .accessibilityHidden(true)
            }
            HStack(alignment: .bottom, spacing: 8) {
                NIAskBox(ask: NIAsk(placeholder: ask.placeholder, context: ask.context, talk: false, plus: ask.plus, submit: { words in
                    await call.typed(words, about: ask.context)
                }), typing: typing, inCall: true)
                NIRoundButton(icon: call.muted ? "mic-off" : "mic", label: call.muted ? "Unmute" : "Mute", size: 54,
                              fill: call.muted ? NI.foreground : nil, ink: call.muted ? NI.background : NI.foreground) { call.toggleMute() }
                NIRoundButton(icon: "x", label: "End the call", size: 54) { call.stop() }
            }
        }
    }

    private var orb: iOSAgentOrb.Status {
        if call.phase == .speaking { return .speaking }
        if call.phase == .thinking || call.phase == .connecting { return .working }
        return call.muted || call.deaf != nil ? .paused : .listening
    }

    private var quietLine: String? {
        if call.deaf != nil { return "It can’t hear you" }
        if call.muted { return "Muted" }
        return router.homeShowing || call.hearing.isEmpty ? nil : String(call.hearing.suffix(160))
    }

    private var state: String {
        if let line = quietLine { return line }
        switch call.phase {
        case .off: return ""
        case .connecting: return "Starting"
        case .listening: return "Listening"
        case .thinking: return "Thinking"
        case .speaking: return "Speaking"
        }
    }
}

/// A call with the agent on a page whose words go to someone else, or that has no message box.
struct AgentCallStrip: View {
    @ObservedObject private var call = AgentCall.shared

    var body: some View {
        HStack(spacing: 6) {
            Button { AppRouter.shared.go(to: .home) } label: {
                HStack(spacing: 12) {
                    iOSAgentOrb(status: call.phase == .speaking ? .speaking : call.muted ? .paused : .listening, size: 30).frame(width: 34, height: 34)
                    if let since = call.startedAt { TalkClock(since: since) }
                    Spacer(minLength: 0)
                }
                .frame(maxHeight: .infinity)
                .contentShape(Rectangle())
            }
            .buttonStyle(.niPress)
            .accessibilityHint("Back to the chat")
            NIRoundButton(icon: call.muted ? "mic-off" : "mic", label: call.muted ? "Unmute" : "Mute", floating: false) { call.toggleMute() }
            NIRoundButton(icon: "x", label: "End the call", floating: false) { call.stop() }
        }
        .padding(.leading, 12)
        .padding(.trailing, 6)
        .frame(height: 56)
        .niRaised(Capsule())
    }
}

/// "Talking for 2 min", in the title's place.
struct TalkClock: View {
    let since: Date

    var body: some View {
        TimelineView(.periodic(from: since, by: 15)) { time in
            let minutes = Int(time.date.timeIntervalSince(since) / 60)
            Text(minutes < 1 ? "Talking" : "Talking for \(minutes) min")
                .ni(.caption).monospacedDigit().foregroundStyle(NI.quiet)
        }
    }
}
