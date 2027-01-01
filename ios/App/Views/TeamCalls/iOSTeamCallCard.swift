import SwiftUI

/// A call's message in its conversation: one going on, with who is in it and Join; one that is over;
/// one the person missed.
struct iOSTeamCallCard: View {
    let message: TeamChatMessage
    @ObservedObject var model: TeamChatConversationModel
    @ObservedObject private var calls = TeamCallCenter.shared
    @ObservedObject private var writing = TeamCallWriting.shared
    @State private var going = false

    private var store: TeamChatStore { model.store }
    private var view: TeamCallView? { message.callId.flatMap { model.calls[$0] } }
    private var kind: TeamChatChannelKind { model.channel?.kind ?? .channel }

    private var words: TeamCallCardText {
        let card = TeamCallCard.of(message: message.body, view: view, channelKind: kind, inCallId: calls.session?.callId)
        let row = message.callId.flatMap { writing.rows[$0.lowercased()] }
        return .of(card, view: view, author: message.authorMemberId, me: store.me,
                   writer: row?.wasWrittenDown == true ? store.agentName : nil) { store.members[$0]?.name ?? "A teammate" }
    }

    var body: some View {
        let words = words
        HStack(spacing: 12) {
            icon(words.kind)
            VStack(alignment: .leading, spacing: 0) {
                Text(words.title).ni(.head)
                Text(words.detail).ni(.small).foregroundStyle(NI.quiet)
            }
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .combine)
            if let action = words.action, calls.available, model.channel?.archivedAt == nil {
                Button(action) { go(words.kind) }
                    .buttonStyle(.niSmall(action == "Join" ? .primary : .second))
                    .disabled(going)
                    .accessibilityHint(words.kind == .live ? "" : "Calls them now")
            }
        }
        .foregroundStyle(NI.foreground)
        .padding(.vertical, 10)
        .padding(.leading, 14)
        .padding(.trailing, 10)
        .background(NI.muted, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
        .task(id: words.kind) { if words.kind == .over, let id = message.callId { writing.want(id, again: true) } }
    }

    @ViewBuilder private func icon(_ kind: TeamCallCardText.Kind) -> some View {
        switch kind {
        case .live: NIIcon("phone", size: 22).foregroundStyle(NI.Ink.green)
        case .missed: NIIcon("phone-missed", size: 22).foregroundStyle(NI.Ink.red)
        case .over, .unanswered: NIIcon("phone-off", size: 22).foregroundStyle(NI.quiet)
        }
    }

    private func go(_ kind: TeamCallCardText.Kind) {
        going = true
        Task {
            await TeamCallJoining.go(channelId: model.channelId, callId: kind == .live ? message.callId : nil, kind: self.kind,
                                     label: model.channel.map(store.title(of:)) ?? "Call")
            going = false
        }
    }
}

/// The conversation's call button: starts a call there with the camera off, or opens the one the
/// person is in. Hidden while calling is off on the server.
struct iOSTeamCallButton: View {
    let channel: TeamChatChannel
    @ObservedObject var store: TeamChatStore
    @ObservedObject private var calls = TeamCallCenter.shared
    @State private var going = false

    var body: some View {
        if calls.available, channel.archivedAt == nil {
            let title = store.title(of: channel)
            let here = calls.session?.channelId == channel.id.lowercased()
            NIRoundButton(icon: "phone", label: here ? "Open the call" : "Call \(title.hasPrefix("#") ? String(title.dropFirst()) : title)") {
                going = true
                Task {
                    await TeamCallJoining.go(channelId: channel.id, kind: channel.kind, label: title)
                    going = false
                }
            }
            .disabled(going)
        }
    }
}
