import SwiftUI

/// The first minutes: the agent says hello, asks what the person does, and then where their mail lives.
/// Shown once, to someone who hasn't been set up on the website either.
@MainActor
final class FirstTalk: ObservableObject {
    static let shared = FirstTalk()

    enum Stage { case unknown, meet, talking, reading, over }
    @Published private(set) var stage: Stage = .unknown
    @Published private(set) var agentName: String?
    /// The account that was connected here, and whether its mail has come in.
    @Published private(set) var connected: String?
    @Published private(set) var mailIsIn = false

    private var checked: UUID?
    private init() {}

    var isOn: Bool { stage == .talking || stage == .reading }

    private var me: String { agentName.map { "I’m \($0), your agent." } ?? "I’m your agent." }
    private var hello: String { "Hi \(SupabaseManager.shared.personName.split(separator: " ").first.map(String.init) ?? "there"). \(me)" }
    var spokenHello: String { "\(hello) You can talk to me the way you’d talk to a person at the shop." }
    var typedHello: String { "\(hello) What’s your business?" }
    /// Whether the hello was spoken: the line in the conversation is the one that was said.
    @Published private(set) var spoke = false

    static let about = "This is the person’s first conversation, in the iPhone app. The app already said hello and asked what their business is. After their answer the app itself shows buttons to connect their mail and calendar, so ask where those live and don’t send links."

    func check() async {
        for _ in 0..<60 where AppAPI.workspace == nil { try? await Task.sleep(for: .milliseconds(250)) }
        guard let workspace = AppAPI.workspace, checked != workspace else { return }
        struct Answer: Decodable {
            struct Member: Decodable {
                struct Progress: Decodable { let phoneFirstTalk: Bool? }
                let onboardingCompletedAt: String?
                let onboardingProgress: Progress?
            }
            struct Account: Decodable { let provider: String? }
            let member: Member
            let connectedAccounts: [Account]?
        }
        struct Profile: Decodable { let assistantName: String? }
        // Not knowing is not a reason to stand in the way: it asks again next time.
        guard let answer: Answer = try? await AppAPI.call("GET", "/api/account/onboarding") else { return }
        checked = workspace
        guard answer.member.onboardingCompletedAt == nil, answer.member.onboardingProgress?.phoneFirstTalk != true,
              !(answer.connectedAccounts ?? []).contains(where: { ["google", "microsoft"].contains($0.provider) }) else { return stage = .over }
        agentName = (try? await AppAPI.call("GET", "/api/account/profile", as: Profile.self))?.assistantName
        stage = .meet
    }

    func byTalking() {
        spoke = true
        stage = .talking
        AppRouter.shared.go(to: .home)
        AgentCall.shared.start(about: Self.about, greeting: spokenHello + " So, what’s your business?")
    }

    func byTyping() {
        stage = .talking
        AppRouter.shared.go(to: .home)
    }

    /// Over, or skipped. The website's own setup stays there for the rest.
    func finish() {
        stage = .over
        Task { _ = try? await AppAPI.call("PATCH", "/api/account/onboarding", body: ["progress": ["phoneFirstTalk": true]], as: AppAPI.Done.self) }
    }

    func didConnect(_ account: String) {
        connected = account
        stage = .reading
        Task {
            struct Status: Decodable {
                struct Account: Decodable { let capability: String?; let lastSyncAt: String? }
                let accounts: [Account]
            }
            for _ in 0..<60 where stage == .reading && !mailIsIn {
                if let status: Status = try? await AppAPI.call("GET", "/api/oauth/status") {
                    mailIsIn = status.accounts.contains { $0.capability == "email" && $0.lastSyncAt != nil }
                }
                try? await Task.sleep(for: .seconds(5))
            }
        }
    }

    #if DEBUG
    func setPreview(_ page: String) {
        agentName = "Joseph"
        switch page {
        case "PhMeet", "PhMicAsk": stage = .meet
        case "PhConnect", "PhConnectType": stage = .talking; spoke = page == "PhConnect"
        case "PhReading": stage = .reading; spoke = true; connected = "Google"
        default: stage = .over
        }
    }
    #endif
}

/// The agent says who it is, before the iPhone's own question about the microphone.
struct MeetPage: View {
    @ObservedObject private var first = FirstTalk.shared

    var body: some View {
        ScrollView {
            VStack(spacing: 0) {
                iOSAgentOrb(status: .speaking, size: 132).frame(width: 220, height: 236).padding(.top, 60)
                Text(first.spokenHello).ni(.title).fontWeight(.medium)
                Text("I need your microphone for that. It’s on only while we talk or while you record.")
                    .ni(.sub).foregroundStyle(NI.quiet).frame(maxWidth: 280).padding(.top, 12)
            }
            .multilineTextAlignment(.center)
            .foregroundStyle(NI.foreground)
            .frame(maxWidth: .infinity)
            .padding(.horizontal, 22)
            .padding(.bottom, 20)
        }
        .scrollBounceBehavior(.basedOnSize)
        .safeAreaInset(edge: .bottom) {
            VStack(spacing: 10) {
                // The call asks for the microphone itself; without it, the conversation says so and typing works.
                Button { first.byTalking() } label: { Label { Text("Turn on the microphone") } icon: { NIIcon("mic", size: 19) } }
                    .buttonStyle(.niPrimary)
                Button("I’ll type for now") { first.byTyping() }.buttonStyle(.niPlain)
            }
            .padding(.horizontal, 22)
            .padding(.bottom, 8)
            .background(NI.background)
        }
        .background(NI.background.ignoresSafeArea())
    }
}

/// What the app itself says at the end of the first conversation: where to connect, and how far it is.
struct FirstTalkTail: View {
    @ObservedObject var chat: iOSEveChatViewModel
    @ObservedObject private var first = FirstTalk.shared
    @StateObject private var account = ConnectAccount()

    private var answered: Bool { !chat.isProcessing && chat.messages.contains { $0.role == .user } && chat.messages.last?.role == .assistant }

    var body: some View {
        if first.stage == .talking, answered {
            NICardFrame {
                NICardHead(section: .mail, text: "Mail and calendar")
                NIRow(title: "Google", detail: Text("Gmail and Google Calendar"), lead: { NIAvatar(name: "Google", size: 36) }) { connect(.google).buttonStyle(.niSmall(.primary)) }
                NIRow(title: "Microsoft", detail: Text("Outlook mail and calendar"), line: false, lead: { NIAvatar(name: "Microsoft", size: 36) }) { connect(.microsoft).buttonStyle(.niSmall(.second)) }
            }
            .padding(.top, 4)
            // While typing, Skip is at the top.
            if AgentCall.shared.isOn { FlowRow(spacing: 8) { NIHint(text: "“Skip this”") { first.finish() } }.padding(.top, 4) }
        }
        if first.stage == .reading {
            AgentWords { Text("I’m reading your mail and calendar. This is what I have so far.").ni(.body) }
            NICardFrame {
                VStack(alignment: .leading, spacing: 14) {
                    step("\(first.connected ?? "Your account") is connected", done: true)
                    step(first.mailIsIn ? "Your mail is in" : "Reading your mail", done: first.mailIsIn)
                }
            }
            .padding(.top, 4)
            FlowRow(spacing: 8) {
                NIHint(text: "“Show me who’s waiting”") {
                    first.finish()
                    if AgentCall.shared.isOn { AgentCall.shared.pressed("Show me who’s waiting") }
                    else { Task { _ = await AskAnywhere.shared.send("Show me who’s waiting", context: nil) } }
                }
            }
            .padding(.top, 4)
        }
    }

    private func step(_ words: String, done: Bool) -> some View {
        HStack(spacing: 13) {
            if done { NIIcon("check", size: 20).foregroundStyle(NI.Ink.green) } else { iOSAgentOrb(status: .working, size: 20) }
            Text(words).ni(.body)
        }
    }

    private func connect(_ kind: ConnectAccount.Kind) -> some View {
        Button(account.busy == kind ? "Connecting" : "Connect") {
            Task {
                do { if try await account.mailAndCalendar(kind) != nil { first.didConnect(kind == .google ? "Google" : "Microsoft") } }
                catch { Toasts.shared.show(AppAPI.words(error)) }
            }
        }
        .disabled(account.busy != nil)
    }
}
