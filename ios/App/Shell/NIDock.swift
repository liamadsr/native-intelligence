import SwiftUI

/// The bottom of a page: the message box with Talk, and on the three main places the bottom bar.
/// During a call the agent's orb stands over the box, with mute and end beside it.
struct NIDock: View {
    let ask: NIAsk?
    var tabs = false
    @ObservedObject private var call = AgentCall.shared
    @ObservedObject private var recording = iOSRecordingService.shared
    @FocusState private var typing: Bool

    /// A phone with a Home button keeps no space at the bottom.
    static var hasHomeIndicator: Bool {
        UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.windows.first }.first.map { $0.safeAreaInsets.bottom > 0 } ?? true
    }

    var body: some View {
        VStack(spacing: 10) {
            iOSTeamCallBar()
            if recording.hasActiveSession { RecordingBar() }
            BrowserBar()
            if let ask {
                if call.isOn, ask.talk {
                    AgentCallBar(ask: ask, typing: $typing)
                } else {
                    if call.isOn { AgentCallStrip() }
                    NIAskBox(ask: ask, typing: $typing)
                }
            } else if call.isOn { AgentCallStrip() }
            if tabs, !typing { NITabBar() }
        }
        .padding(.horizontal, 14)
        .padding(.top, call.isOn && ask?.talk == true ? 26 : 8)
        // "Move it to 11" is about the page in front, wherever the call began.
        .onAppear { if ask?.talk == true { call.page = ask?.context } }
        .onChange(of: ask?.context) { _, now in if ask?.talk == true { call.page = now } }
        // The design's bar sits a little into the space iOS keeps for the home indicator.
        .padding(.bottom, typing || !Self.hasHomeIndicator ? 8 : -8)
        .background {
            LinearGradient(stops: [.init(color: NI.background.opacity(0), location: 0),
                                   .init(color: NI.background, location: call.isOn ? 0.25 : 0.14)],
                           startPoint: .top, endPoint: .bottom)
                .ignoresSafeArea()
                .allowsHitTesting(false)
        }
        .animation(.easeOut(duration: 0.2), value: typing)
    }
}

/// The message box: plus, words, dictation and Talk. With words in it, one round Send button takes
/// the place of the microphone and Talk until it is empty again.
struct NIAskBox: View {
    let ask: NIAsk
    var typing: FocusState<Bool>.Binding
    /// Smaller, inside a call's row: no dictation and no Talk, since the call is listening.
    var inCall = false

    @State private var text = ""
    @State private var sending = false
    @StateObject private var dictation = ChatDictationService()
    @ObservedObject private var recording = iOSRecordingService.shared
    @ObservedObject private var drafts = AskDrafts.shared
    @ObservedObject private var tray = ChatTray.shared
    @ObservedObject private var call = AgentCall.shared
    #if DEBUG
    @State private var showingPlus = ["PhAdd", "PhAddMeeting"].contains(PreviewServer.value("-previewPage"))
    #else
    @State private var showingPlus = false
    #endif

    /// Files go to the agent; where the words go to a person, they don't show.
    private var files: [ChatTray.Item] { ask.submit == nil || ask.takesFiles || inCall ? tray.items : [] }
    private var canSend: Bool { !words.isEmpty || files.contains { $0.file != nil } }

    /// Before this dictation began, to go back to when it is thrown away.
    @State private var kept = ""
    @State private var thrown = false

    private var words: String { text.trimmingCharacters(in: .whitespacesAndNewlines) }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            if let problem = dictation.errorMessage {
                Text(problem).ni(.caption).foregroundStyle(NI.quiet).padding(.horizontal, 16)
            }
            VStack(alignment: .leading, spacing: 0) {
            if let reply = ask.reply { ReplyingRow(reply: reply, name: ask.chat?.agentName ?? "") { ask.chat?.replying = nil } }
            if !files.isEmpty { TrayRow(items: files).padding(.top, 10).padding(.horizontal, 8) }
            if dictation.isListening { heard } else {
            HStack(alignment: .bottom, spacing: 0) {
                if ask.plus {
                    NIRoundButton(icon: "plus", label: "Add a photo, a file or a recording", floating: false) { showingPlus = true }
                        .padding(.bottom, 5)
                } else {
                    Color.clear.frame(width: 12, height: 44)
                }
                TextField("", text: $text, prompt: Text(prompt).foregroundStyle(NI.quiet), axis: .vertical)
                    .font(.ni(16))
                    .foregroundStyle(NI.foreground)
                    .lineLimit(1...6)
                    .focused(typing)
                    .padding(.vertical, 16)
                    .padding(.horizontal, 2)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityLabel(ask.placeholder)
                trailing.padding(.bottom, 6)
            }
            }
            }
            .padding(.leading, 4)
            .padding(.trailing, 6)
            .frame(minHeight: 54)
            .niRaised(RoundedRectangle(cornerRadius: 27, style: .continuous))
            .animation(.easeOut(duration: 0.2), value: ask.reply)
            .overlay { if typing.wrappedValue { RoundedRectangle(cornerRadius: 28, style: .continuous).inset(by: -1).stroke(NI.agent, lineWidth: 2) } }
        }
        .onAppear {
            dictation.onFinalText = { heard in if !thrown { text = text.isEmpty ? heard : text + " " + heard } }
            #if DEBUG
            if PreviewServer.value("-previewPage") == "PhChatDictate" { text = "Remind me to call Priya"; dictation.setPreview(interim: "about the prices before") }
            #endif
        }
        .onDisappear { dictation.stop() }
        .onChange(of: drafts.offered) { _, offered in
            guard let offered else { return }
            text = offered
            drafts.offered = nil
            typing.wrappedValue = true
        }
        .onChange(of: ask.reply) { _, now in if now != nil { typing.wrappedValue = true } }
        .onChange(of: drafts.returned) { _, back in
            guard let back, let chat = ask.chat, back.chat == ObjectIdentifier(chat) else { return }
            drafts.returned = nil
            // What was typed meanwhile stays, after it.
            text = words.isEmpty ? back.words : back.words + "\n" + text
            typing.wrappedValue = true
        }
        .sheet(isPresented: $showingPlus) { PlusSheet() }
    }

    private var prompt: String { files.contains { $0.meeting != nil } ? "Ask about it" : ask.placeholder }

    /// While it listens, the box grows with the words as they come: gray until they are sure.
    private var heard: some View {
        VStack(alignment: .leading, spacing: 0) {
            Group {
                if text.isEmpty, dictation.interimText.isEmpty { Text("Listening").foregroundStyle(NI.quiet) }
                else { Text(text) + Text((text.isEmpty ? "" : " ") + dictation.interimText).foregroundStyle(NI.quiet) }
            }
            .ni(.lead)
            .foregroundStyle(NI.foreground)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.top, 14).padding(.horizontal, 14).padding(.bottom, 2)
            HStack(spacing: 6) {
                NIRoundButton(icon: "x", label: "Throw it away", floating: false) { thrown = true; dictation.stop(); text = kept }
                NIWave(height: 14, bars: 18).foregroundStyle(NI.quiet).frame(maxWidth: .infinity)
                Button { dictation.stop(); typing.wrappedValue = true } label: {
                    RoundedRectangle(cornerRadius: 2.5).fill(NI.foreground).frame(width: 14, height: 14)
                        .frame(width: 42, height: 42).background(NI.tintActive, in: Circle())
                }
                .buttonStyle(.niPress).accessibilityLabel("Stop and check it")
                Button {
                    dictation.stop()
                    Task {
                        // The last words arrive while it stops.
                        for _ in 0..<40 where dictation.isListening { try? await Task.sleep(for: .milliseconds(100)) }
                        send()
                    }
                } label: {
                    NIIcon("arrow-up", size: 21).foregroundStyle(NI.onPrimary).frame(width: 42, height: 42).background(NI.primary, in: Circle())
                }
                .buttonStyle(.niPress).accessibilityLabel("Send")
            }
            .padding(.vertical, 6)
        }
        .onAppear { drafts.dictating = true }
        .onDisappear { drafts.dictating = false }
    }

    @ViewBuilder private var trailing: some View {
        if canSend {
            Button(action: send) {
                NIIcon("arrow-up", size: 21).foregroundStyle(NI.onPrimary)
                    .frame(width: 42, height: 42)
                    .background(NI.primary, in: Circle())
            }
            .buttonStyle(.niPress)
            .disabled(sending || (!files.isEmpty && tray.uploading))
            .opacity(sending || (!files.isEmpty && tray.uploading) ? 0.4 : 1)
            .accessibilityLabel("Send")
        } else if !inCall {
            HStack(spacing: 0) {
                Button { kept = text; thrown = false; dictation.start() } label: {
                    NIIcon("mic", size: 21)
                        .foregroundStyle(NI.foreground)
                        .frame(width: 42, height: 42)
                }
                .buttonStyle(.niPress)
                .disabled(recording.hasActiveSession || call.isOn)
                .opacity(recording.hasActiveSession || call.isOn ? 0.38 : 1)
                .accessibilityLabel("Dictate")
                if ask.talk {
                    Button { dictation.stop(); AgentCall.shared.start(about: ask.context) } label: {
                        HStack(spacing: 8) {
                            NIWave()
                            Text("Talk").font(.ni(15, .semibold)).fixedSize()
                        }
                        .foregroundStyle(NI.onPrimary)
                        .padding(.leading, 14)
                        .padding(.trailing, 17)
                        .frame(height: 42)
                        .background(NI.primary, in: Capsule())
                    }
                    .buttonStyle(.niPress)
                    .disabled(recording.hasActiveSession)
                    .opacity(recording.hasActiveSession ? 0.38 : 1)
                    .accessibilityLabel("Talk with your agent")
                    .accessibilityHint(recording.hasActiveSession ? "The recording has the microphone" : "")
                }
            }
        }
    }

    private func send() {
        let going = files.compactMap(\.file)
        let words = words.isEmpty && !going.isEmpty ? ChatFile.wordless(going.count) : words
        guard !words.isEmpty, !sending else { return }
        dictation.stop()
        sending = true
        let sent = text
        Task {
            let took: Bool
            if let submit = ask.submit { took = await submit(words) }
            else { took = await AskAnywhere.shared.send(words, context: inCall ? ask.context : tray.context(ask.context), files: going, reply: ask.reply) }
            // During a call the call takes the files itself, with the words.
            // What was typed meanwhile stays.
            if took { if text == sent { text = "" }; if ask.submit == nil || ask.takesFiles { tray.sent(going) } }
            sending = false
        }
    }
}

/// The message being answered, on the box.
private struct ReplyingRow: View {
    let reply: MessageReply
    let name: String
    let off: () -> Void

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            NIIcon("reply", size: 18).padding(.top, 2)
            VStack(alignment: .leading, spacing: 0) {
                Text("Replying to \(name)").ni(.caption)
                Text(reply.selected == true ? "“\(reply.quote)”" : reply.quote).ni(.sub).foregroundStyle(NI.foreground).lineLimit(2)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .combine)
            Button(action: off) { NIIcon("x", size: 19).foregroundStyle(NI.foreground).frame(width: 44, height: 44).contentShape(Rectangle()) }
                .buttonStyle(.niPress).padding(.top, -8).padding(.bottom, -6)
                .accessibilityLabel("Don’t reply to it")
        }
        .foregroundStyle(NI.quiet)
        .padding(.top, 12).padding(.leading, 12)
    }
}

/// What waits to go with the words: a small picture, or a file's name, each with a way to take it out.
private struct TrayRow: View {
    let items: [ChatTray.Item]

    var body: some View {
        ScrollView(.horizontal) {
            HStack(spacing: 8) {
                ForEach(items) { item in
                    if item.meeting != nil {
                        HStack(spacing: 6) {
                            NIIcon("audio-lines", size: 16)
                            Text(item.name).font(.ni(13)).lineLimit(1).frame(maxWidth: 150).fixedSize(horizontal: true, vertical: false)
                            Button { ChatTray.shared.remove(item.id) } label: { NIIcon("x", size: 15).frame(width: 30, height: 36).contentShape(Rectangle().inset(by: -5)) }
                                .buttonStyle(.niPress).accessibilityLabel("Take off \(item.name)")
                        }
                        .foregroundStyle(NI.foreground)
                        .padding(.leading, 11)
                        .frame(height: 36)
                        .background(NI.tintHover, in: Capsule())
                    } else {
                    HStack(spacing: 8) {
                        if let image = item.image { Image(uiImage: image).resizable().scaledToFill().frame(width: 52, height: 52).clipShape(RoundedRectangle(cornerRadius: 12)) }
                        else { NIIcon("file-text", size: 20).padding(.leading, 12); Text(item.name).ni(.small).lineLimit(1).frame(maxWidth: 160) }
                        Button { ChatTray.shared.remove(item.id) } label: { NIIcon("x", size: 16).frame(width: 36, height: 52) }
                            .buttonStyle(.niPress).accessibilityLabel("Take out \(item.name)")
                    }
                    .foregroundStyle(NI.foreground)
                    .background(NI.muted, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                    .opacity(item.file == nil ? 0.55 : 1)
                    .accessibilityValue(item.problem ?? (item.file == nil ? "Loading" : ""))
                    }
                }
            }
        }
        .scrollIndicators(.hidden)
    }
}

/// A recording that goes on while the person is somewhere else in the app.
struct RecordingBar: View {
    @ObservedObject private var recording = iOSRecordingService.shared

    static func finish() { Task { await RecordingWork.shared.finishAndOpen() } }

    var body: some View {
        HStack(spacing: 8) {
            Button { AppRouter.shared.cover = .recording } label: {
                HStack(spacing: 14) {
                    Circle().fill(NI.recordRed).frame(width: 12, height: 12).padding(.leading, 8)
                    VStack(alignment: .leading, spacing: 0) {
                        Text(recording.isPaused ? "Paused" : "Recording").ni(.head)
                        Text(recording.formattedDuration).ni(.caption).monospacedDigit().foregroundStyle(NI.quiet)
                    }
                    Spacer(minLength: 0)
                }
                .foregroundStyle(NI.foreground)
                .frame(maxHeight: .infinity)
                .contentShape(Rectangle())
            }
            .buttonStyle(.niPress)
            .accessibilityHint("Opens the recording")
            Button("Finish") { Self.finish() }.buttonStyle(.niSmall(.primary))
        }
        .padding(.leading, 12)
        .padding(.trailing, 10)
        .frame(height: 56)
        .niRaised(Capsule())
    }
}

/// Words put into the message box for the person to finish or send (Edit on a card, "say something else").
@MainActor
final class AskDrafts: ObservableObject {
    static let shared = AskDrafts()
    @Published var offered: String?
    /// Words taken back from a conversation, for that conversation's own box.
    struct Returned: Equatable { let words: String; let chat: ObjectIdentifier }
    @Published var returned: Returned?
    /// While words are dictated into the box, the agent on Home listens.
    @Published var dictating = false
    private init() {}
}

/// The places and the record button: bigger icons, no names. VoiceOver reads the name and the count.
struct NITabBar: View {
    @ObservedObject private var router = AppRouter.shared
    @ObservedObject private var needs = NeedsYou.shared
    @ObservedObject private var recording = iOSRecordingService.shared
    @ObservedObject private var team = TeamChatStore.shared
    @ObservedObject private var own = OwnAgent.shared

    var body: some View {
        HStack(spacing: 10) {
            HStack(spacing: 0) {
                switch NIBar.used {
                case .agent:
                    place(.home, "house", "Home")
                    place(.team, "messages-square", "Team chat", count: TeamChatUnread.badge(team.channels), says: "unread")
                    place(.agent, nil, own.name, count: needs.count)
                case .lists:
                    place(.home, "message-circle", "Home")
                    place(.todo, "list-checks", "To do", count: needs.count)
                    place(.made, "files", "Made for you")
                }
            }
            .padding(4)
            .frame(height: 60)
            .niRaised(Capsule())
            Button { router.cover = .recording } label: {
                Circle().fill(NI.recordRed)
                    .frame(width: 22.4, height: 22.4)
                    .overlay { Circle().stroke(NI.recordRed, lineWidth: 1.6).frame(width: 27.6, height: 27.6) }
                    .frame(width: 64, height: 60)
                    .niRaised(Capsule())
            }
            .buttonStyle(.niPress)
            .accessibilityLabel(recording.hasActiveSession ? "Back to the recording" : "Record a meeting or a thought")
        }
    }

    /// Without an icon it is the agent itself.
    private func place(_ place: AppRouter.Place, _ icon: String?, _ name: String, count: Int = 0, says: String = "need you") -> some View {
        let on = router.place == place
        return Button { router.go(to: place) } label: {
            Group { if let icon { NIIcon(icon, size: 28) } else { AgentNowFace(size: 29, counted: true) } }
                .foregroundStyle(on ? NI.foreground : NI.quiet)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background { if on { Capsule().fill(NI.tintActive) } }
                .overlay(alignment: .top) {
                    if count > 0 {
                        Text(count > 99 ? "99+" : "\(count)")
                            .font(.custom("NIInter-SemiBold", fixedSize: 12))
                            .foregroundStyle(.white)
                            .padding(.horizontal, 5)
                            .frame(minWidth: 19, minHeight: 19)
                            .background(NI.agent, in: Capsule())
                            .background { Capsule().fill(NI.raise).padding(-2) }
                            .offset(x: 17.5, y: 4)
                    }
                }
                .contentShape(Capsule())
        }
        .buttonStyle(.niPress)
        .accessibilityLabel(name)
        .accessibilityValue(count > 0 ? "\(count) \(says)" : "")
        .accessibilityAddTraits(on ? .isSelected : [])
    }
}
