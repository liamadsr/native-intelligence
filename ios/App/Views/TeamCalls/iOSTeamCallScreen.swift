import SwiftUI

/// The open call: who is in it, and the buttons under them. Put away, it is `iOSTeamCallBar`.
struct iOSTeamCallScreen: View {
    let center: TeamCallCenter
    @ObservedObject var session: TeamCallSession
    @ObservedObject private var writing = TeamCallWriting.shared
    @ObservedObject private var turn = PhoneTurn.shared
    /// The person put the shared screen away, to see everyone.
    @State private var everyone: Bool
    @State private var adding: Bool

    init(center: TeamCallCenter, session: TeamCallSession, adding: Bool = false, everyone: Bool = false) {
        self.center = center
        self.session = session
        _adding = State(initialValue: adding)
        _everyone = State(initialValue: everyone)
    }

    private var tiles: [TeamCallTile] { TeamCallTiles.tiles(session.peers) }
    private var people: [TeamCallTile] { tiles.filter { $0.kind == .person } }
    private var shared: TeamCallTile? { tiles.first { $0.kind == .screen } }
    /// The agent's name, only while it really writes the call down.
    private var writer: String? { writing.isWriting(session.callId) ? TeamChatStore.shared.agentName : nil }

    var body: some View {
        VStack(spacing: 8) {
            header
            VStack(spacing: 8) {
                tip
                stage
            }
            .padding(.horizontal, 12)
            TeamCallControls(center: center, session: session)
        }
        .foregroundStyle(NI.foreground)
        .background(NI.background.ignoresSafeArea())
        .overlay {
            if let shared, !everyone, let angle = turn.angle {
                SidewaysScreen(tile: shared, session: session, angle: angle) { everyone = true }
            }
        }
        .task(id: session.callId) { if let id = session.callId { await writing.follow(id) } }
        .task(id: shared != nil) { await turn.watch(shared != nil) }
        .onChange(of: shared?.id) { everyone = false }
        .sheet(isPresented: $adding) { TeamCallAddSheet(center: center, session: session) }
    }

    private var header: some View {
        HStack(spacing: 8) {
            NIRoundButton(icon: "chevron-down", label: "Keep talking and look around") { center.expanded = false }
            VStack(spacing: 0) {
                Text(TeamCallText.title(session.label)).ni(.bar).lineLimit(1).accessibilityAddTraits(.isHeader)
                CallStatus(session: session, type: .body)
            }
            .frame(maxWidth: .infinity)
            // A direct message's call is for its two people: the server lets nobody else in.
            if session.channelKind == .channel {
                NIRoundButton(icon: "user-plus", label: "Bring someone in") { adding = true }
            } else {
                Color.clear.frame(width: 44, height: 44).accessibilityHidden(true)
            }
        }
        .padding(.horizontal, 14)
        .padding(.top, 4)
    }

    // MARK: Why they can't hear or see the person

    @ViewBuilder private var tip: some View {
        let state = session.state
        if let notice = state.notice {
            TeamCallTip(icon: "mic-off", words: "\(notice). You’re listening until you unmute.", action: "Unmute") {
                Task { await center.continueAfterNotice() }
            }
        } else if state.mic == .denied {
            TeamCallTip(icon: "mic-off", words: "The microphone is off for Native Intelligence, so they can’t hear you.", action: "Turn it on", run: openSettings)
        } else if state.mic == .missing {
            TeamCallTip(icon: "mic-off", words: "No microphone was found, so they can’t hear you.")
        }
        if state.camera == .denied {
            TeamCallTip(icon: "video-off", words: "The camera is off for Native Intelligence, so they can’t see you.", action: "Turn it on", run: openSettings)
        }
    }

    // MARK: The people

    @ViewBuilder private var stage: some View {
        if let shared, !everyone {
            VStack(spacing: 8) {
                SharedScreen(tile: shared, session: session) { everyone = true }
                strip
            }
        } else if people.count < 2 {
            if let me = people.first {
                TeamCallTileView(tile: me, session: session, look: .full).overlay(alignment: .topLeading) { notesPill }
            } else {
                RoundedRectangle(cornerRadius: 26, style: .continuous).fill(NI.muted).accessibilityHidden(true)
            }
        } else if people.count == 2, let other = people.first(where: { !$0.isLocal }) {
            TeamCallTileView(tile: other, session: session, look: .full, onSeeScreen: seeScreen(of: other))
                .overlay(alignment: .topLeading) { if shared == nil { notesPill } }
                .overlay(alignment: .bottomTrailing) {
                    if let me = people.first(where: \.isLocal) {
                        TeamCallTileView(tile: me, session: session, look: .own)
                            .frame(width: 104, height: 150)
                            .background { RoundedRectangle(cornerRadius: 25, style: .continuous).fill(NI.background).padding(-3) }
                            .padding(.trailing, 12)
                            .padding(.bottom, 12)
                    }
                }
        } else {
            grid
        }
    }

    @ViewBuilder private var notesPill: some View {
        if let writer {
            HStack(spacing: 8) {
                iOSAgentOrb(status: .listening, size: 16).frame(width: 20, height: 20).accessibilityHidden(true)
                Text("\(writer) takes notes").font(.ni(13, .medium)).lineLimit(1)
            }
            .padding(.leading, 10)
            .padding(.trailing, 14)
            .frame(minHeight: 36)
            .background(NI.raise, in: Capsule())
            .padding(12)
            .accessibilityElement(children: .combine)
        }
    }

    private enum Cell: Identifiable {
        case person(TeamCallTile), agent(String)
        var id: String { if case let .person(tile) = self { tile.id } else { "agent" } }
    }

    /// Two in a row, filling the page while they fit it.
    @ViewBuilder private var grid: some View {
        let cells = people.map(Cell.person) + (writer.map { [Cell.agent($0)] } ?? [])
        let rows = stride(from: 0, to: cells.count, by: 2).map { Array(cells[$0 ..< min($0 + 2, cells.count)]) }
        if rows.count <= 3 {
            VStack(spacing: 8) { ForEach(rows, id: \.first!.id) { row($0) } }
        } else {
            ScrollView {
                LazyVStack(spacing: 8) { ForEach(rows, id: \.first!.id) { row($0).frame(height: 200) } }.padding(5)
            }
            .scrollIndicators(.hidden)
            .padding(-5)
        }
    }

    private func row(_ cells: [Cell]) -> some View {
        HStack(spacing: 8) {
            ForEach(cells) { cell in
                switch cell {
                case let .person(tile): TeamCallTileView(tile: tile, session: session, look: .tile, onSeeScreen: seeScreen(of: tile))
                case let .agent(name): TeamCallAgentTile(name: name, small: false)
                }
            }
        }
    }

    private var strip: some View {
        GeometryReader { box in
            ScrollView(.horizontal) {
                HStack(spacing: 8) {
                    let width = max(72, (box.size.width - 24) / 4)
                    ForEach(people) { TeamCallTileView(tile: $0, session: session, look: .strip).frame(width: width) }
                    if let writer { TeamCallAgentTile(name: writer, small: true).frame(width: width) }
                }
                .frame(height: 112)
            }
            .scrollIndicators(.hidden)
            .scrollClipDisabled()
        }
        .frame(height: 112)
    }

    private func seeScreen(of tile: TeamCallTile) -> (() -> Void)? {
        shared?.identity == tile.identity ? { everyone = false } : nil
    }
}

@MainActor private func openSettings() {
    if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
}

/// Something the person should know during the call, with the one thing to do about it.
private struct TeamCallTip: View {
    let icon: String
    let words: String
    var action: String?
    var run: () -> Void = {}

    var body: some View {
        HStack(spacing: 12) {
            NIIcon(icon, size: 20)
            Text(words).ni(.small).fixedSize(horizontal: false, vertical: true).frame(maxWidth: .infinity, alignment: .leading)
            if let action { Button(action, action: run).buttonStyle(.niSmall(.second)) }
        }
        .padding(.vertical, 12)
        .padding(.leading, 16)
        .padding(.trailing, 12)
        .background(NI.muted, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
    }
}

/// Microphone, camera, where the sound goes, leave.
private struct TeamCallControls: View {
    let center: TeamCallCenter
    @ObservedObject var session: TeamCallSession

    var body: some View {
        let mic = session.state.mic, camera = session.state.camera
        let blocked = mic == .denied || mic == .missing
        HStack(spacing: 18) {
            control(mic == .on ? "mic" : "mic-off", blocked ? "Your microphone is off" : mic == .on ? "Mute" : "Unmute", on: mic == .off) {
                if mic == .denied { openSettings() } else { Task { await center.setMuted(mic == .on) } }
            }
            .disabled(mic == .missing)
            .opacity(blocked ? 0.55 : 1)
            control(camera == .on ? "video" : "video-off", camera == .on ? "Turn your camera off" : "Turn your camera on", on: camera == .on) {
                Task { await session.toggleCamera() }
            }
            iOSAudioRoutePicker()
                .overlay { NIIcon("volume-2", size: 24).allowsHitTesting(false) }
                .frame(width: 64, height: 64)
                .background(NI.tintHover, in: Circle())
                .accessibilityElement(children: .contain)
            Button { Task { await center.hangUp() } } label: {
                NIIcon("phone-off", size: 24).foregroundStyle(.white).frame(width: 64, height: 64).background(NI.danger, in: Circle())
            }
            .buttonStyle(.niPress)
            .accessibilityLabel("Leave the call")
        }
        .padding(.top, 4)
        .padding(.bottom, 4)
    }

    private func control(_ icon: String, _ label: String, on: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            NIIcon(icon, size: 24)
                .foregroundStyle(on ? NI.background : NI.foreground)
                .frame(width: 64, height: 64)
                .background(on ? NI.foreground : NI.tintHover, in: Circle())
        }
        .buttonStyle(.niPress)
        .accessibilityLabel(label)
    }
}
