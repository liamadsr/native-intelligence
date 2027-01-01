//
//  TeamChatRouter.swift
//  Native Intelligence
//
//  Where team chat is in Home's navigation stack, and where a tapped push
//  takes the person (PushTap decides the steps; this takes them): another
//  workspace's push switches workspace first, a team chat push opens its
//  channel at the message (its thread over it for a reply), the agent's
//  push opens the chat.
//

import Foundation
import SwiftUI

/// A team chat screen in Home's stack.
enum TeamChatRoute: Hashable {
    case list
    /// A channel, scrolled to a message when one is named.
    case channel(id: String, focus: String?)
    case thread(channelId: String, rootId: String, focus: String?)
    /// What is new, by channel.
    case unread
    /// The threads with something new.
    case threads
    /// What mentions the person: Incoming, on its mentions.
    case mentions
    /// Who or where a new message goes.
    case new
    /// Team chat's own search, with a person or a place already picked.
    case search(TeamChatNarrow)
    /// About a channel.
    case about(channelId: String)
    /// About a teammate.
    case person(memberId: String)
    /// The files sent in a channel or a direct message.
    case files(channelId: String)
    /// One file, with the line that says who sent it and when.
    case file(TeamChatAttachment, line: String)
}

@MainActor
final class TeamChatRouter: ObservableObject {
    static let shared = TeamChatRouter()

    /// The team chat pages that are open: the last ones of the app's own path. Setting them starts over
    /// from the place the person is in, so a tapped push shows whatever was up.
    var path: [TeamChatRoute] {
        get { AppRouter.shared.path.compactMap { if case .team(let route) = $0 { route } else { nil } } }
        set {
            AppRouter.shared.cover = nil
            guard NIBar.used == .agent, newValue.first == .list else { return AppRouter.shared.path = newValue.map(AppRoute.team) }
            // The list is one of the bar's places.
            AppRouter.shared.go(to: .team)
            AppRouter.shared.path = newValue.dropFirst().map(AppRoute.team)
        }
    }
    /// Asks Home to show the chat with the agent (the agent's push).
    @Published var chatRequest = 0
    /// Whether the chat with the agent is up (its push then shows no banner).
    var chatOpen = false

    private init() {}

    /// Opens what was picked on the New message page in its place, so Back goes past it. Not once the person has gone elsewhere.
    func replace(with route: TeamChatRoute) {
        var path = AppRouter.shared.path
        guard path.last == .team(.new) else { return }
        path.removeLast()
        path.append(.team(route))
        AppRouter.shared.path = path
    }

    func openList() {
        path = [.list]
    }

    /// A tapped push, or a link: take its steps. On a cold launch the person's workspaces
    /// aren't loaded yet; they are waited for (a while), so another workspace's push switches
    /// to it first instead of opening in the wrong one.
    func open(_ route: PushRoute) async {
        await workspacesLoaded()
        let workspaces = Set(WorkspaceService.shared.memberships.map { $0.workspaceId.uuidString.lowercased() })
        let current = WorkspaceService.shared.workspaceId?.uuidString.lowercased()
        for step in PushTap.steps(for: route, currentWorkspaceId: current, memberOf: workspaces) {
            switch step {
            case let .switchWorkspace(id):
                guard let uuid = UUID(uuidString: id) else { continue }
                try? await WorkspaceService.shared.switchWorkspace(to: uuid)
            case let .openTeamChat(channelId, messageId, rootId):
                if let rootId {
                    path = [.list, .channel(id: channelId, focus: rootId), .thread(channelId: channelId, rootId: rootId, focus: messageId)]
                } else {
                    path = [.list, .channel(id: channelId, focus: messageId)]
                }
            case .openChat:
                path = []
                chatRequest += 1
            }
        }
    }

    /// Until WorkspaceService has filled its list (sign-in, then its bootstrap), at most `timeout`.
    private func workspacesLoaded(timeout: TimeInterval = 20) async {
        let deadline = Date().addingTimeInterval(timeout)
        while !WorkspaceService.shared.hasLoadedWorkspaces, Date() < deadline {
            try? await Task.sleep(nanoseconds: 200_000_000)
        }
    }
}
