import SwiftUI

/// The call, put away: a bar that stands just above the message box on whatever page is open. A press
/// on it opens the call again. Draws nothing while there is no call, or while the call is open.
struct iOSTeamCallBar: View {
    @ObservedObject private var center = TeamCallCenter.shared


    var body: some View {
        if let session = center.session, !center.expanded {
            CallBar(center: center, session: session)
        }
    }
}

private struct CallBar: View {
    let center: TeamCallCenter
    @ObservedObject var session: TeamCallSession

    var body: some View {
        let muted = session.state.mic != .on
        let blocked = session.state.mic == .denied || session.state.mic == .missing
        let title = TeamCallText.title(session.label)
        HStack(spacing: 8) {
            Button { center.expanded = true } label: {
                HStack(spacing: 14) {
                    Circle().fill(session.state.connection == .connected ? NI.Ink.green : NI.Ink.orange)
                        .frame(width: 12, height: 12).padding(.leading, 8)
                    VStack(alignment: .leading, spacing: 0) {
                        Text(title).ni(.head).lineLimit(1)
                        CallStatus(session: session)
                    }
                    Spacer(minLength: 0)
                }
                .frame(minHeight: 56)
                .contentShape(Rectangle())
            }
            .buttonStyle(.niPress)
            .accessibilityElement(children: .combine)
            .accessibilityHint("Opens the call")
            NIRoundButton(icon: muted ? "mic-off" : "mic", label: blocked ? "Your microphone is off" : muted ? "Unmute" : "Mute", floating: false) {
                if blocked { center.expanded = true } else { Task { await center.setMuted(!muted) } }
            }
            Button { Task { await center.hangUp() } } label: {
                NIIcon("phone-off", size: 20).foregroundStyle(.white)
                    .frame(width: 40, height: 40).background(NI.danger, in: Circle())
                    .frame(width: 44, height: 44).contentShape(Rectangle())
            }
            .buttonStyle(.niPress)
            .accessibilityLabel("Leave the call")
        }
        .foregroundStyle(NI.foreground)
        .padding(.leading, 12)
        .padding(.trailing, 8)
        .niRaised(RoundedRectangle(cornerRadius: 28, style: .continuous))
        .task(id: session.callId) { if let id = session.callId { await TeamCallWriting.shared.follow(id) } }
    }
}

/// The line under a call's name.
struct CallStatus: View {
    @ObservedObject var session: TeamCallSession
    var type: NIType = .caption
    @ObservedObject private var writing = TeamCallWriting.shared

    var body: some View {
        let store = TeamChatStore.shared
        let ringing = session.callId.flatMap { writing.rows[$0] }.map { row in
            (row.ringing ?? []).map { TeamCallText.first(store.members[$0.lowercased()]?.name ?? "") }
        }
        TimelineView(.periodic(from: session.state.connectedAt ?? .now, by: 1)) { time in
            Text(TeamCallText.status(session.state, alone: session.peers.count < 2, isDM: session.channelKind == .dm, ringing: ringing, now: time.date))
                .ni(type).monospacedDigit().lineLimit(1)
                .foregroundStyle(NI.quiet)
        }
    }
}

/// Somebody calls, in the app: for where the iPhone's own call screen can't show it.
struct iOSIncomingCallView: View {
    let center: TeamCallCenter
    let ring: TeamCallIncoming

    var body: some View {
        let words = TeamCallText.ring(name: ring.callerName, isChannel: ring.channelKind == .channel, channel: ring.channelName)
        VStack(spacing: 0) {
            Spacer().frame(maxHeight: 108)
            NIAvatar(name: words.who, size: 124)
            Text(words.who).ni(.big).multilineTextAlignment(.center).padding(.top, 26).accessibilityAddTraits(.isHeader)
            Text(words.line).ni(.body).foregroundStyle(NI.quiet).multilineTextAlignment(.center).padding(.top, 4)
            Spacer()
            HStack(alignment: .top, spacing: 0) {
                answer("Decline", "phone-off", NI.danger) {
                    center.declineInApp()
                    Toasts.shared.show("\(TeamCallText.first(words.who)) knows you can’t talk now")
                }
                answer("Answer", "phone", NI.dyn(0x1F8A4C, 0x1F8A4C)) { center.answerInApp() }
            }
            .padding(.horizontal, 24)
            .padding(.bottom, 30)
        }
        .foregroundStyle(NI.foreground)
        .padding(.horizontal, 14)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(NI.background.ignoresSafeArea())
    }

    private func answer(_ name: String, _ icon: String, _ fill: Color, action: @escaping () -> Void) -> some View {
        VStack(spacing: 10) {
            Button(action: action) {
                NIIcon(icon, size: 27).foregroundStyle(.white).frame(width: 76, height: 76).background(fill, in: Circle())
            }
            .buttonStyle(.niPress)
            .accessibilityLabel(name)
            Text(name).ni(.small).foregroundStyle(NI.quiet).accessibilityHidden(true)
        }
        .frame(maxWidth: .infinity)
    }
}
