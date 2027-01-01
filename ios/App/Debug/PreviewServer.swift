#if DEBUG
import SwiftUI

/// Stands in for the server while the app is opened over made-up data, to compare a screen with its
/// design without signing in. DEBUG builds only.
///
///   xcrun simctl launch <device> com.dial8-iOS-26 -previewApp YES -previewPage PhMail
///
/// Pages go by their name in the design file. Each part of the app keeps its own answers and pages in
/// `App/Debug/Preview<Part>.swift`.
@MainActor
enum PreviewServer {
    struct Answer {
        let method: String
        /// The whole path, or its start when it ends in `*`.
        let path: String
        let json: String
        init(_ method: String = "GET", _ path: String, _ json: String) {
            self.method = method
            self.path = path
            self.json = json
        }
    }

    static let on = ProcessInfo.processInfo.arguments.contains("-previewApp")
    static let workspace = UUID(uuidString: "00000000-0000-4000-8000-000000000001")!
    static let person = "Alex Rivera"

    static func value(_ flag: String) -> String? {
        let arguments = ProcessInfo.processInfo.arguments
        guard let at = arguments.firstIndex(of: flag), arguments.indices.contains(at + 1) else { return nil }
        return arguments[at + 1]
    }

    static let answers: [Answer] = home + todo + incoming + made + captures + mail + calendar + leads + people + deals + drive + grow + agents + reviews + settings + cards
    static let pages: [String: [AppRoute]] = [homePages, todoPages, madePages, capturesPages, mailPages, calendarPages, leadsPages, peoplePages, dealsPages,
                                              drivePages, growPages, agentsPages, reviewsPages, settingsPages, browserPages].reduce(into: [:]) { $0.merge($1) { a, _ in a } }

    /// The more exact path wins; a query is matched when the answer names one.
    static func data(_ method: String, _ path: String) throws -> Data {
        let bare = path.split(separator: "?").first.map(String.init) ?? path
        let fits = answers.filter { answer in
            guard answer.method == method else { return false }
            if answer.path.hasSuffix("*") { return path.hasPrefix(answer.path.dropLast()) || bare.hasPrefix(answer.path.dropLast()) }
            return answer.path == path || answer.path == bare
        }
        if let answer = fits.max(by: { $0.path.count < $1.path.count }) { return Data(answer.json.utf8) }
        if method != "GET" { return Data("{}".utf8) }
        print("[Preview] no answer for \(method) \(path)")
        throw EveHTTPError(status: 404, code: "PREVIEW", message: "The preview has no data for this.")
    }

    /// A time today, or on a day from today, as the server writes it.
    nonisolated static func at(_ hour: Int, _ minute: Int = 0, day: Int = 0) -> String {
        let start = Calendar.current.startOfDay(for: .now)
        let date = Calendar.current.date(byAdding: DateComponents(day: day, hour: hour, minute: minute), to: start)!
        return date.formatted(.iso8601)
    }
}

/// The app over made-up data.
struct AppPreview: View {
    private let page = PreviewServer.value("-previewPage") ?? "PhHome"
    private static let signIn: [String: [SignInFlow.Page]] = [
        "PhWelcome": [], "PhSignUp": [.signUp], "PhSignIn": [.signIn], "PhSignInWrong": [.signIn], "PhForgot": [.forgot],
        "PhLink": [.link(LinkMail(kind: .signIn, email: "alex@fernhillflowers.example"))],
    ]

    var body: some View {
        if let path = Self.signIn[page] { SignInFlow(path: path) } else if CallPreview.pages.contains(page) { CallPreview(page: page) } else { shell }
    }

    private var shell: some View {
        AppShell().task {
            FirstTalk.shared.setPreview(page)
            if page == "PhOffline" {
                Signal.shared.setPreview(online: false)
                Outbox.shared.hold("Tell Theo to bring the big vases", context: nil)
            }
            if ["PhRecAround", "PhSpacesRec"].contains(page) { iOSRecordingService.shared.setPreview(seconds: 768) }
            if page == "PhChatMeeting" { ChatTray.shared.add(meeting: UUID(), title: "Nora, wedding flowers") }
            if page == "PhCamera" { AppRouter.shared.cover = .camera }
            if page == "PhTodo" || page.hasPrefix("PhInc") { AppRouter.shared.go(to: .todo) }
            if page.hasPrefix("PhMade") { AppRouter.shared.go(to: .made) }
            if page.hasPrefix("PhVar") || page.hasPrefix("PhCard") { TeamChatFixture.fillShop() }
            if page == "PhVarTeam" || page == "PhTeam" && NIBar.used == .agent { AppRouter.shared.place = .team }
            if ["PhVarAgent", "PhVarNotes", "PhVarDone"].contains(page) { AppRouter.shared.place = .agent }
            if page == "PhRecord" { AppRouter.shared.cover = .recording }
            ChatSessionStore.shared.general.showPreview(page)
            AgentCall.shared.showPreview(page)
            BrowserWatch.shared.showPreview(page)
            if page == "PhAsked" { AskAnywhere.shared.answer = .init(words: "What’s new in my mail?", context: nil) }
            guard let path = PreviewServer.pages[page], !path.isEmpty else { return }
            var quick = Transaction()
            quick.disablesAnimations = true
            withTransaction(quick) { AppRouter.shared.path = path }
        }
    }
}
#endif
