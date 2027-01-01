import AVFoundation
import SwiftUI
import UIKit

/// What is going on with the bubbles of one conversation: the one being held, and the one a quote led to.
@MainActor
final class ChatHold: ObservableObject {
    struct Held: Identifiable {
        let id = UUID()
        let message: AgentMessage
        /// Nil for the person's own message.
        let bubble: AnswerBubble?
        /// Whether these words are all of the message.
        var alone = true
        var step: ChatHoldSheet.Step = .what
    }

    @Published var held: Held?
    /// The bubble lit for a moment, by its place in the scroll.
    @Published private(set) var lit: String?
    /// Where a quote wants to go.
    @Published var going: String?

    /// The message a quote is from.
    func jump(to reply: MessageReply, in chat: iOSEveChatViewModel) {
        guard let spot = Self.spot(of: reply, in: chat) else { return }
        going = spot
        Task {
            try? await Task.sleep(for: .milliseconds(300))
            lit = spot
            try? await Task.sleep(for: .seconds(1))
            if lit == spot { lit = nil }
        }
    }

    static func spot(of reply: MessageReply, in chat: iOSEveChatViewModel) -> String? {
        guard let message = chat.messages.first(where: { chat.serverIDs[$0.id] == reply.messageId }) else { return nil }
        guard message.role == .assistant else { return name(message.id, 0) }
        let bubbles = chat.drawn(message).flatMap(\.self)
        let at = bubbles.firstIndex { MessageReply.plain($0.words, .max).contains(reply.quote.trimmingCharacters(in: CharacterSet(charactersIn: "…"))) }
        return name(message.id, at ?? 0)
    }

    static func name(_ message: UUID, _ index: Int) -> String { "\(message)#\(index)" }
}

private struct BubbleLitKey: EnvironmentKey { static let defaultValue = false }
extension EnvironmentValues {
    /// The ring around the message a quote led to.
    var bubbleLit: Bool { get { self[BubbleLitKey.self] } set { self[BubbleLitKey.self] = newValue } }
}

// MARK: - The agent's answer

/// An answer in the order it came, each of its bubbles ready to be swiped, held and reacted to.
/// A card keeps its own buttons: holding one does nothing.
struct AnswerView: View {
    let message: AgentMessage
    var asked: String?
    @ObservedObject var chat: iOSEveChatViewModel
    @ObservedObject var hold: ChatHold

    private struct Part: Identifiable {
        enum What { case bubble(AnswerBubble), card(ChatCard) }
        let id: String
        let what: What
    }

    private var pieces: [ChatPiece] { chat.pieces[message.id].flatMap { $0.isEmpty ? nil : $0 } ?? [.text(message.content)] }

    private var parts: [Part] {
        let drawn = chat.drawn(message, asked: asked)
        var out: [Part] = [], text = 0, bubbles = 0
        for (index, piece) in pieces.enumerated() {
            switch piece {
            case .text:
                for bubble in drawn[text] {
                    out.append(Part(id: ChatHold.name(message.id, bubbles), what: .bubble(bubble)))
                    bubbles += 1
                }
                text += 1
            case .card(let card): out.append(Part(id: "\(message.id)-card-\(index)", what: .card(card)))
            }
        }
        return out
    }

    var body: some View {
        let parts = parts
        let count = parts.count { if case .bubble = $0.what { true } else { false } }
        ForEach(parts) { part in
            switch part.what {
            case .bubble(let bubble): AgentBubble(name: part.id, message: message, bubble: bubble, alone: count == 1, chat: chat, hold: hold)
            case .card(let card): ChatCardView(card: card, words: pieces.said).padding(.vertical, 4)
            }
        }
    }
}

private struct AgentBubble: View {
    let name: String
    let message: AgentMessage
    let bubble: AnswerBubble
    let alone: Bool
    @ObservedObject var chat: iOSEveChatViewModel
    @ObservedObject var hold: ChatHold
    @ObservedObject private var outbox = Outbox.shared
    @ObservedObject private var reader = ReadAloud.shared

    private var spot: ReactionSpot? { bubble.place.map { ReactionSpot(message: message.id, place: $0) } }
    private var canReply: Bool { chat.reply(to: bubble, of: message, alone: alone) != nil }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            words
                .environment(\.bubbleLit, hold.lit == name)
                .accessibilityAction(named: "React") { open(.emoji) }
                .accessibilityAction(named: "Reply", reply)
                .accessibilityAction(named: "Copy") { ChatHoldSheet.copy(bubble.words) }
                .accessibilityAction(named: "More") { open(.what) }
                .modifier(SwipeToReply(on: canReply, reply: reply))
            if let (place, reaction) = chat.reaction(on: bubble, of: message.id) {
                let spot = ReactionSpot(message: message.id, place: place)
                ReactionChip(emoji: reaction.emoji, waiting: outbox.holds(spot)) { chat.react(spot, nil) }
            }
            if let answering = chat.answering, answering.message == message.id, bubble.places.contains(answering.place), let emoji = chat.reactions[message.id]?[answering.place]?.emoji {
                UnderLine(words: MessageReaction.taken(emoji, by: chat.agentName), button: "Undo") { chat.react(answering, nil) }
                    .transition(.opacity)
            }
            if reader.reading == name { UnderLine(words: "Reading it to you", button: "Stop") { reader.stop() } }
        }
        .id(name)
    }

    @ViewBuilder private var words: some View {
        switch bubble.shape {
        case .words:
            AgentWords { ReplyWords(text: bubble.words) }
                .contentShape(Rectangle())
                .onLongPressGesture(minimumDuration: 0.35) { open(.what) }
                .accessibilityElement(children: .combine)
        case .long(let long): LongAnswerCard(answer: long, at: message.timestamp) { open(.what) }
        }
    }

    private func reply() {
        guard let reply = chat.reply(to: bubble, of: message, alone: alone) else { return }
        chat.replying = reply
    }

    private func open(_ step: ChatHoldSheet.Step) {
        UIImpactFeedbackGenerator(style: .medium).impactOccurred()
        hold.held = .init(message: message, bubble: bubble, alone: alone, step: step == .emoji && (spot == nil || !chat.canReact(to: message.id)) ? .what : step)
    }
}

/// The emoji on a bubble. A press takes it off.
private struct ReactionChip: View {
    let emoji: String
    let waiting: Bool
    let off: () -> Void
    @Environment(\.accessibilityReduceMotion) private var still
    @State private var shown = false

    var body: some View {
        Button(action: off) {
            Text(emoji).font(.system(size: 17))
                .padding(.horizontal, 8)
                .frame(minWidth: 36, minHeight: 32)
                .background(NI.raise, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                .overlay { RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(NI.ring, lineWidth: 0.5) }
                .padding(2)
                .background(NI.background, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
                .contentShape(Rectangle().inset(by: -6))
        }
        .buttonStyle(.niPress)
        .opacity(waiting ? 0.6 : 1)
        .scaleEffect(shown || still ? 1 : 0.4)
        .onAppear { withAnimation(still ? nil : .spring(duration: 0.3, bounce: 0.45)) { shown = true } }
        .padding(.top, -11)
        .padding(.leading, 12)
        .accessibilityLabel("Your reaction: \(emoji). Take it off")
        .accessibilityValue(waiting ? "Waiting to send" : "")
    }
}

/// A quiet line under a bubble, with the one thing that can be done about it.
private struct UnderLine: View {
    var words: String?
    let button: String
    var mine = false
    let press: () -> Void

    var body: some View {
        HStack(spacing: 10) {
            if let words { Text(words).ni(.small).foregroundStyle(NI.quiet) }
            Button(action: press) { Text(button).font(.ni(14, .semibold)).foregroundStyle(NI.foreground).padding(.horizontal, 4).frame(minWidth: 44, minHeight: 44).contentShape(Rectangle()) }
                .buttonStyle(.niPress)
        }
        .padding(.horizontal, mine ? 0 : 14)
        .frame(maxWidth: .infinity, alignment: mine ? .trailing : .leading)
    }
}

// MARK: - The person's own message

/// The person's message, with what it answers above it and Undo under it while that is possible.
struct MyMessage: View {
    let message: AgentMessage
    @ObservedObject var chat: iOSEveChatViewModel
    @ObservedObject var hold: ChatHold

    private var photos: [URL] { chat.photos[message.id] ?? [] }
    private var notSent: Bool { chat.failed?.id == message.id }
    private var canUndo: Bool { chat.undoable == message.id }

    var body: some View {
        VStack(alignment: .trailing, spacing: 8) {
            ForEach(photos, id: \.self) { url in
                AsyncImage(url: url) { $0.resizable().scaledToFit() } placeholder: { NI.muted.frame(width: 226, height: 150) }
                    .frame(maxWidth: 226, maxHeight: 300)
                    .clipShape(RoundedRectangle(cornerRadius: 19, style: .continuous))
                    .padding(5)
                    .background(NI.ownWords, in: RoundedRectangle(cornerRadius: 24, style: .continuous))
                    .accessibilityLabel("Your photo")
            }
            VStack(alignment: .trailing, spacing: 4) {
                if let reply = chat.quotes[message.id] {
                    QuotePill(reply: reply, press: ChatHold.spot(of: reply, in: chat) == nil ? nil : { hold.jump(to: reply, in: chat) })
                }
                if photos.isEmpty || message.content != ChatFile.wordless(photos.count) {
                    HStack {
                        Spacer(minLength: 40)
                        MyWords(text: message.content)
                            .environment(\.bubbleLit, hold.lit == ChatHold.name(message.id, 0))
                            .onLongPressGesture(minimumDuration: 0.35) {
                                UIImpactFeedbackGenerator(style: .medium).impactOccurred()
                                hold.held = .init(message: message, bubble: nil)
                            }
                            .accessibilityAction(named: "Copy") { ChatHoldSheet.copy(message.content) }
                            .accessibilityActions { if canUndo { Button("Undo", action: undo) } }
                    }
                }
            }
            if notSent || canUndo { UnderLine(words: notSent ? "Not sent" : nil, button: "Undo", mine: true, press: undo).disabled(!canUndo).padding(.top, -8) }
        }
        .frame(maxWidth: .infinity, alignment: .trailing)
        .id(ChatHold.name(message.id, 0))
    }

    private func undo() { Task { await chat.takeBack() } }
}

/// The words a message answers, above it. A press goes to them.
struct QuotePill: View {
    let reply: MessageReply
    var press: (() -> Void)?

    var body: some View {
        HStack(spacing: 0) {
            Spacer(minLength: 50)
            if let press {
                Button(action: press) { pill }.buttonStyle(.niPress).accessibilityLabel("Answers: \(reply.quote)").accessibilityHint("Goes to that message")
            } else { pill.accessibilityElement(children: .ignore).accessibilityLabel("Answers: \(reply.quote)") }
        }
    }

    private var pill: some View {
        HStack(alignment: .top, spacing: 7) {
            NIIcon("reply", size: 15).padding(.top, 2)
            Text(reply.quote).ni(.small).lineLimit(2).multilineTextAlignment(.leading)
        }
        .foregroundStyle(NI.quiet)
        .padding(.horizontal, 13)
        .padding(.vertical, 8)
        .overlay { RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(NI.fieldLine, lineWidth: 1) }
        .contentShape(Rectangle())
    }
}

/// A message that waits for a signal.
struct WaitingMessage: View {
    let waiting: Outbox.Waiting

    var body: some View {
        VStack(alignment: .trailing, spacing: 4) {
            Group {
                if let reply = waiting.reply { QuotePill(reply: reply) }
                HStack { Spacer(minLength: 40); MyWords(text: waiting.words) }
            }
            .opacity(0.7)
            UnderLine(words: "Waiting to send", button: "Undo", mine: true) { Outbox.shared.takeBack(waiting.id) }
        }
        .frame(maxWidth: .infinity, alignment: .trailing)
    }
}

// MARK: - Swipe to reply

/// The bubble comes along with the finger, and an arrow fills in once it is far enough.
private struct SwipeToReply: ViewModifier {
    let on: Bool
    let reply: () -> Void
    @State private var x: CGFloat = 0
    @Environment(\.accessibilityReduceMotion) private var still
    private static let enough: CGFloat = 56

    func body(content: Content) -> some View {
        content
            .offset(x: x)
            .background(alignment: .leading) {
                if x > 0 {
                    let ready = x >= Self.enough
                    NIIcon("reply", size: 19)
                        .foregroundStyle(ready ? NI.onPrimary : NI.foreground)
                        .frame(width: 36, height: 36)
                        .background(ready ? NI.primary : NI.tintHover, in: Circle())
                        .opacity(min(1, x / Self.enough))
                        .offset(x: -8)
                        .accessibilityHidden(true)
                }
            }
            .gesture(ReplyPan(on: on, moved: move, ended: end))
    }

    private func move(_ by: CGFloat) {
        // It gets heavier once it is past the point.
        let now = by <= 64 ? max(0, by) : 64 + (by - 64) * 0.18
        if x < Self.enough, now >= Self.enough { UIImpactFeedbackGenerator(style: .light).impactOccurred() }
        x = now
    }

    private func end(_ whole: Bool) {
        let goes = whole && x >= Self.enough
        withAnimation(still ? nil : .spring(duration: 0.3, bounce: 0.2)) { x = 0 }
        if goes { reply() }
    }
}

/// A drag to the right, and nothing else: up and down scrolls, the left edge goes back, and a wide table
/// under the finger keeps its own way sideways.
private struct ReplyPan: UIGestureRecognizerRepresentable {
    let on: Bool
    let moved: (CGFloat) -> Void
    let ended: (Bool) -> Void

    func makeCoordinator(converter: CoordinateSpaceConverter) -> Coordinator { Coordinator() }

    func makeUIGestureRecognizer(context: Context) -> UIPanGestureRecognizer {
        let pan = UIPanGestureRecognizer()
        pan.maximumNumberOfTouches = 1
        pan.delegate = context.coordinator
        pan.isEnabled = on
        return pan
    }

    func updateUIGestureRecognizer(_ pan: UIPanGestureRecognizer, context: Context) { if pan.isEnabled != on { pan.isEnabled = on } }

    func handleUIGestureRecognizerAction(_ pan: UIPanGestureRecognizer, context: Context) {
        switch pan.state {
        case .began, .changed: moved(pan.translation(in: pan.view).x)
        case .ended: ended(true)
        case .cancelled, .failed: ended(false)
        default: break
        }
    }

    final class Coordinator: NSObject, UIGestureRecognizerDelegate {
        func gestureRecognizerShouldBegin(_ recognizer: UIGestureRecognizer) -> Bool {
            guard let pan = recognizer as? UIPanGestureRecognizer, let view = pan.view else { return false }
            let speed = pan.velocity(in: view)
            guard speed.x > 0, speed.x > abs(speed.y) * 1.5 else { return false }
            guard pan.location(in: nil).x - pan.translation(in: nil).x > 24 else { return false }
            var under = view.hitTest(pan.location(in: view), with: nil)
            while let now = under, now !== view {
                if let scroll = now as? UIScrollView, scroll.contentSize.width > scroll.bounds.width + 1 { return false }
                under = now.superview
            }
            return true
        }
    }
}

// MARK: - The sheet

/// The one sheet of a held message: the message, six emojis, and what can be done with it.
struct ChatHoldSheet: View {
    enum Step { case what, emoji, part, wrong }

    let held: ChatHold.Held
    @ObservedObject var chat: iOSEveChatViewModel
    @State private var step: Step
    @State private var picked: Int?
    @State private var why = ""
    @Environment(\.dismiss) private var dismiss

    init(held: ChatHold.Held, chat: iOSEveChatViewModel) {
        self.held = held
        self.chat = chat
        _step = State(initialValue: held.step)
    }

    static func copy(_ words: String) {
        UIPasteboard.general.string = ChatReplyText.strippingComments(words)
        Toasts.shared.show("Copied.")
    }

    var body: some View {
        NISheet {
            switch step {
            case .what: if let bubble = held.bubble { theirs(bubble) } else { mine }
            case .emoji:
                TeamChatSheetTitle(text: "React")
                LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 0), count: 6), spacing: 10) {
                    ForEach(MessageReaction.all, id: \.self) { face($0) }
                }
                .padding(.top, 6)
            case .part: if let bubble = held.bubble { parts(bubble) }
            case .wrong: wrong
            }
        }
        .task { if held.bubble != nil { await chat.loadRatings() } }
    }

    private func card(_ who: String, _ words: String, fill: Color) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(who).ni(.caption).foregroundStyle(NI.quiet)
            Text(words).ni(.body).lineLimit(3)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 16).padding(.vertical, 13)
        .background(fill, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
        .padding(.horizontal, -6)
        .padding(.bottom, 12)
        .accessibilityElement(children: .combine)
    }

    // MARK: The agent's

    private var spot: ReactionSpot? {
        guard let bubble = held.bubble, chat.canReact(to: held.message.id) else { return nil }
        // Another emoji takes the place of the one that is there.
        return (chat.reaction(on: bubble, of: held.message.id)?.place ?? bubble.place).map { ReactionSpot(message: held.message.id, place: $0) }
    }

    @ViewBuilder private func theirs(_ bubble: AnswerBubble) -> some View {
        let reply = chat.reply(to: bubble, of: held.message, alone: held.alone)
        card(chat.agentName, MessageReply.plain(bubble.words), fill: NI.muted)
        if spot != nil {
            HStack(spacing: 0) {
                ForEach(MessageReaction.quick, id: \.self) { face($0); Spacer(minLength: 0) }
                Button { step = .emoji } label: { NIIcon("smile-plus", size: 21).frame(width: 46, height: 46).background(NI.tintHover, in: Circle()) }
                    .buttonStyle(.niPress).accessibilityLabel("More reactions")
            }
            .padding(.bottom, 6)
        }
        if let reply {
            NISheetRow(icon: "reply", title: "Reply") { dismiss(); after { chat.replying = reply } }
            if MessageReply.sentences(bubble.words).count > 1 { NISheetRow(icon: "text-select", title: "Reply to part of it") { step = .part } }
        }
        NISheetRow(icon: "copy", title: "Copy") { Self.copy(bubble.words); dismiss() }
        NISheetRow(icon: "volume-2", title: "Read it to me", line: reply != nil) {
            dismiss()
            let index = chat.drawn(held.message).flatMap(\.self).firstIndex(of: bubble) ?? 0
            after { ReadAloud.shared.read(bubble.words, as: ChatHold.name(held.message.id, index)) }
        }
        if reply != nil {
            HStack(spacing: 8) {
                Text("How was this answer?").ni(.sub).foregroundStyle(NI.quiet).frame(maxWidth: .infinity, alignment: .leading)
                thumb("thumbs-up", "Good answer", good: true)
                thumb("thumbs-down", "Bad answer", good: false)
            }
            .padding(.top, 12)
        }
    }

    private func thumb(_ icon: String, _ label: String, good: Bool) -> some View {
        let on = chat.ratings[held.message.id] == good
        return Button {
            chat.rate(held.message.id, good: on ? nil : good)
            if !on, !good { step = .wrong }
        } label: {
            NIIcon(icon, size: 20)
                .foregroundStyle(on ? NI.background : NI.foreground)
                .frame(width: 46, height: 46)
                .background(on ? NI.foreground : NI.tintHover, in: Circle())
        }
        .buttonStyle(.niPress)
        .accessibilityLabel(label)
        .accessibilityAddTraits(on ? .isSelected : [])
    }

    private func face(_ emoji: String) -> some View {
        let on = spot.flatMap { chat.reactions[$0.message]?[$0.place]?.emoji } == emoji
        return Button {
            if let spot { chat.react(spot, on ? nil : emoji) }
            dismiss()
        } label: {
            Text(emoji).font(.system(size: 23)).frame(width: 46, height: 46).background(NI.tintHover, in: Circle())
                .overlay { if on { Circle().strokeBorder(NI.agent, lineWidth: 2) } }
        }
        .buttonStyle(.niPress)
        .accessibilityAddTraits(on ? .isSelected : [])
    }

    @ViewBuilder private func parts(_ bubble: AnswerBubble) -> some View {
        let all = MessageReply.sentences(bubble.words)
        TeamChatSheetTitle(text: "Press the part you mean")
        VStack(spacing: 6) {
            ForEach(Array(all.enumerated()), id: \.offset) { index, sentence in
                Button { picked = picked == index ? nil : index } label: {
                    Text(sentence).ni(.body).multilineTextAlignment(.leading)
                        .frame(maxWidth: .infinity, minHeight: 24, alignment: .leading)
                        .padding(.horizontal, 14).padding(.vertical, 12)
                        .background(picked == index ? NI.ownWords : NI.muted, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                        .overlay { if picked == index { RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(NI.agent, lineWidth: 1.5) } }
                }
                .buttonStyle(.niPress)
                .accessibilityAddTraits(picked == index ? .isSelected : [])
            }
        }
        HStack(spacing: 8) {
            Button("Copy") { if let picked { Self.copy(all[picked]) }; dismiss() }.buttonStyle(.niCard(.second))
            Button("Reply") {
                guard let picked, let id = chat.serverIDs[held.message.id], let reply = MessageReply(messageId: id, quote: all[picked], part: true, selected: true) else { return }
                dismiss()
                after { chat.replying = reply }
            }
            .buttonStyle(.niCard(.primary))
        }
        .disabled(picked == nil)
        .padding(.top, 14)
    }

    @ViewBuilder private var wrong: some View {
        TeamChatSheetTitle(text: "What went wrong?")
        TextField("You can leave this empty", text: $why, axis: .vertical)
            .font(.ni(16))
            .lineLimit(4...8)
            .padding(14)
            .frame(minHeight: 112, alignment: .top)
            .background(NI.muted, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
            .accessibilityLabel("What went wrong?")
        HStack(spacing: 8) {
            Button("Skip") { dismiss() }.buttonStyle(.niCard(.second))
            Button("Send") {
                let words = why.trimmingCharacters(in: .whitespacesAndNewlines)
                if !words.isEmpty { chat.rate(held.message.id, good: false, why: words) }
                dismiss()
            }
            .buttonStyle(.niCard(.primary))
        }
        .padding(.top, 14)
    }

    // MARK: The person's own

    @ViewBuilder private var mine: some View {
        let canUndo = chat.undoable == held.message.id
        card("You", held.message.content, fill: NI.ownWords)
        if canUndo { NISheetRow(icon: "undo-2", title: "Undo", detail: "Your words go back in the box") { dismiss(); after { Task { await chat.takeBack() } } } }
        NISheetRow(icon: "copy", title: "Copy", line: false) { Self.copy(held.message.content); dismiss() }
    }

    /// The keyboard comes up once the sheet is gone.
    private func after(_ act: @escaping @MainActor () -> Void) {
        Task { try? await Task.sleep(for: .milliseconds(350)); act() }
    }
}

// MARK: - Read aloud

/// Reads one message in the agent's voice.
@MainActor
final class ReadAloud: NSObject, ObservableObject {
    static let shared = ReadAloud()
    /// The bubble being read.
    @Published private(set) var reading: String?
    private let speech = AVSpeechSynthesizer()
    private var last: AVSpeechUtterance?

    override private init() { super.init(); speech.delegate = self }

    func read(_ words: String, as name: String) {
        stop()
        guard !iOSRecordingService.shared.hasActiveSession, !AgentCall.shared.isOn, TeamCallCenter.shared.session == nil else {
            return Toasts.shared.show("I can read it once the microphone is free.")
        }
        let sentences = MessageReply.sentences(words)
        guard !sentences.isEmpty else { return Toasts.shared.show("There’s nothing in it to read out.") }
        do {
            try AVAudioSession.sharedInstance().setCategory(.playback, mode: .spokenAudio, options: .duckOthers)
            try AVAudioSession.sharedInstance().setActive(true)
        } catch { return Toasts.shared.show("I can’t use the speaker right now.") }
        reading = name
        for sentence in sentences {
            let utterance = AVSpeechUtterance(string: sentence)
            utterance.voice = AgentVoice.current
            utterance.postUtteranceDelay = 0.08
            last = utterance
            speech.speak(utterance)
        }
    }

    /// - Parameter handingOver: something else has the sound from here, and sets it up itself.
    func stop(handingOver: Bool = false) {
        guard reading != nil else { return }
        reading = nil
        last = nil
        speech.stopSpeaking(at: .immediate)
        if !handingOver { quiet() }
    }

    private func quiet() {
        guard !iOSRecordingService.shared.hasActiveSession, !AgentCall.shared.isOn, TeamCallCenter.shared.session == nil else { return }
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }
}

extension ReadAloud: AVSpeechSynthesizerDelegate {
    /// A call came in.
    nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didPause utterance: AVSpeechUtterance) {
        Task { @MainActor in self.stop(handingOver: true) }
    }

    nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
        let done = ObjectIdentifier(utterance)
        Task { @MainActor in
            guard let last = self.last, ObjectIdentifier(last) == done else { return }
            self.reading = nil
            self.last = nil
            self.quiet()
        }
    }
}
