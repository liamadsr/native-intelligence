import SwiftUI

/// Every page that opens over one of the places at the bottom. Each part of the app keeps its
/// own list of pages (`MailRoute`, `TodoRoute`, …) next to its screens.
enum AppRoute: Hashable {
    case menu
    case search
    /// Every chat with the agent.
    case chats
    case newChat
    /// A chat from before, by its id.
    case earlierChat(id: UUID, title: String)
    /// A long answer of the agent's, all of it.
    case answer(LongAnswer, at: Date)
    case agents(AgentsRoute)
    case todo(TodoRoute)
    /// Made for you, where the bar has no place for it.
    case made
    case captures(CapturesRoute)
    case projects(ProjectsRoute)
    case mail(MailRoute)
    case calendar(CalendarRoute)
    case leads(LeadsRoute)
    case people(PeopleRoute)
    case deals(DealsRoute)
    case drive(DriveRoute)
    case grow(GrowRoute)
    case reviews(ReviewsRoute)
    case settings(SettingsRoute)
    case team(TeamChatRoute)
    case browser
}

/// Where the person is: one of the bar's places, the pages over it, and what is up over everything.
@MainActor
final class AppRouter: ObservableObject {
    static let shared = AppRouter()

    /// `todo` and `made` stand in one of the two bars, `team` and `agent` in the other (`NIBar`).
    enum Place: Hashable { case home, todo, made, team, agent }

    /// What can cover the whole app. One at a time: a new one takes the old one's place, so a press
    /// of the Action Button is never lost behind something that is already up.
    enum Cover: Identifiable, Equatable {
        case recording
        case camera
        var id: Self { self }
    }

    @Published var place: Place = .home
    @Published var path: [AppRoute] = []
    @Published var cover: Cover?

    private init() {}

    func open(_ route: AppRoute) {
        // Both are places of their own in this bar. The agent's page still opens over a list it was picked from.
        if NIBar.used == .agent {
            if route == .agents(.mine), path.isEmpty { return go(to: .agent) }
            if route == .team(.list) { return go(to: .team) }
        }
        path.append(route)
    }
    func back() { if !path.isEmpty { path.removeLast() } }
    /// Opens something over everything, from outside the app too: an answer's sheet goes down first.
    func bring(_ cover: Cover) {
        guard AskAnywhere.shared.answer != nil else { self.cover = cover; return }
        AskAnywhere.shared.answer = nil
        Task { try? await Task.sleep(for: .milliseconds(600)); self.cover = cover }
    }

    /// Nothing of one space, or one person, goes along to the next.
    func forget(signedOut: Bool) {
        Toasts.shared.clear()
        AgentCall.shared.forget()
        BrowserWatch.shared.forget(signedOut: signedOut)
        ChatTray.shared.forget()
        AskAnywhere.shared.answer = nil
        AskDrafts.shared.offered = nil
        path = []
        NeedsYou.shared.forget()
        Incoming.shared.forget(signedOut: signedOut)
        MadeStore.shared.forget()
        WaitingDrafts.shared.forget()
        DraftFacts.shared.forget()
        CalendarStore.shared.forget()
        CardReader.forget()
        // A page standing in the bar would keep what it read in the last space.
        place = .home
        if signedOut {
            Outbox.shared.forget()
            AgentThreads.forget()
            OwnAgent.shared.forget()
            cover = nil
        }
    }

    /// Back after some work, unless the person has already gone somewhere else meanwhile.
    func back(from here: [AppRoute]) { if path == here { back() } }
    func go(to place: Place) {
        guard NIBar.used == .agent else { path = []; self.place = place; return }
        path = place == .made ? [.made] : []
        self.place = place == .todo || place == .made ? .agent : place
    }

    /// Whether the conversation with the agent is what the person is looking at.
    var homeShowing: Bool { place == .home && path.isEmpty && cover == nil }
}

// MARK: - One line at the bottom, with a way back

/// A short line that something happened, with Undo where there is one.
@MainActor
final class Toasts: ObservableObject {
    static let shared = Toasts()

    struct Toast: Identifiable {
        let id = UUID()
        let text: String
        var undo: (@MainActor () async -> Void)?
        var seconds: TimeInterval
    }

    @Published private(set) var current: Toast?
    /// Pages up now with two buttons above their message box: a message stays clear of them.
    @Published var overButtons = 0
    private var hide: Task<Void, Never>?

    private init() {}

    func show(_ text: String, seconds: TimeInterval? = nil, undo: (@MainActor () async -> Void)? = nil) {
        let toast = Toast(text: text, undo: undo, seconds: seconds ?? (undo == nil ? 3 : 7))
        current = toast
        UIAccessibility.post(notification: .announcement, argument: text)
        hide?.cancel()
        hide = Task { [weak self] in
            try? await Task.sleep(for: .seconds(toast.seconds))
            guard !Task.isCancelled, self?.current?.id == toast.id else { return }
            self?.current = nil
        }
    }

    func clear() {
        hide?.cancel()
        current = nil
    }
}

extension View {
    /// Shows the app's short messages over this view.
    func toastHost(above bottom: CGFloat = 24) -> some View { modifier(ToastHost(bottom: bottom)) }
}

private struct ToastHost: ViewModifier {
    let bottom: CGFloat
    @ObservedObject private var toasts = Toasts.shared

    func body(content: Content) -> some View {
        content.overlay(alignment: .bottom) {
            if let toast = toasts.current {
                ToastView(toast: toast).id(toast.id)
                    .padding(.bottom, bottom)
                    .transition(.move(edge: .bottom).combined(with: .opacity))
            }
        }
        .animation(.easeOut(duration: 0.2), value: toasts.current?.id)
    }
}

struct ToastView: View {
    let toast: Toasts.Toast
    @State private var undoing = false

    var body: some View {
        HStack(spacing: 12) {
            Text(toast.text).ni(.head).fontWeight(.medium)
                .frame(maxWidth: .infinity, alignment: .leading)
            if let undo = toast.undo {
                Button("Undo") {
                    guard !undoing else { return }
                    undoing = true
                    Task {
                        Toasts.shared.clear()
                        await undo()
                    }
                }
                .font(.ni(15, .semibold))
                .frame(minHeight: 44)
                .padding(.horizontal, 4)
            }
        }
        .foregroundStyle(NI.onPrimary)
        .padding(.leading, 18)
        .padding(.trailing, 14)
        .frame(minHeight: 52)
        .background(NI.primary, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
        .padding(.horizontal, 14)
    }
}
