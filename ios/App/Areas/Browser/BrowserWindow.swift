import SwiftUI

/// The agent's browser over whatever page is open: small, at one side, to press or to put away.
struct BrowserWindow: View {
    @ObservedObject private var watch = BrowserWatch.shared
    @ObservedObject private var router = AppRouter.shared
    @ObservedObject private var toasts = Toasts.shared
    @ObservedObject private var agent = OwnAgent.shared
    @ObservedObject private var recording = iOSRecordingService.shared
    @ObservedObject private var call = AgentCall.shared
    @ObservedObject private var team = TeamCallCenter.shared
    @State private var drag: CGSize = .zero
    @State private var putting = false
    @Environment(\.accessibilityReduceMotion) private var still

    private static let width: CGFloat = 188
    private static let height: CGFloat = 158

    private var shows: Bool { watch.place.window == .small && router.path.last != .browser }

    /// Just above the message box, and above what stands on it.
    private func floor(_ page: GeometryProxy) -> CGFloat {
        var above: CGFloat = router.path.isEmpty ? 126 : 60
        if toasts.overButtons > 0 { above += 66 }
        if recording.hasActiveSession { above += 66 }
        if team.session != nil, !team.expanded { above += 66 }
        if call.isOn { above += 74 }
        // The bar stands higher on a phone with a Home button.
        if page.safeAreaInsets.bottom == 0 { above += 16 }
        return above
    }

    var body: some View {
        GeometryReader { page in
            if shows {
                let wide = page.size.width - 28, floor = floor(page), room = page.size.height - floor - Self.height - 60
                window
                    .offset(drag)
                    .padding(.horizontal, 14)
                    .padding(.bottom, floor + min(CGFloat(watch.spot.up), max(room, 0)))
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: watch.spot.left ? .bottomLeading : .bottomTrailing)
                    .highPriorityGesture(DragGesture(minimumDistance: 8, coordinateSpace: .global)
                        .onChanged { drag = $0.translation }
                        .onEnded { end in
                            move {
                                watch.spot = watch.spot.dropped(x: end.predictedEndTranslation.width, y: end.translation.height, width: wide, window: Self.width, room: room)
                                drag = .zero
                            }
                        })
                    .animation(still ? nil : .easeOut(duration: 0.2), value: floor)
                    .transition(.opacity)
            }
        }
        .animation(still ? nil : .easeOut(duration: 0.2), value: shows)
    }

    private func move(_ change: () -> Void) {
        if still { change() } else { withAnimation(.spring(duration: 0.3), change) }
    }

    private var window: some View {
        VStack(spacing: 0) {
            Button { watch.open() } label: {
                ZStack {
                    NI.muted
                    BrowserPicture(screen: watch.screen, here: shows).allowsHitTesting(false).opacity(watch.picture == .live ? 1 : 0)
                    BrowserWaits(picture: watch.picture, small: true)
                }
                .frame(width: Self.width, height: 118)
                .clipped()
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Open \(agent.name)’s browser")
            .accessibilityAction(named: watch.spot.left ? "Move to the right" : "Move to the left") { move { watch.spot.left.toggle() } }
            HStack(spacing: 0) {
                BrowserDriver(short: true).minimumScaleFactor(0.85).frame(maxWidth: .infinity, alignment: .leading)
                Button {
                    putting = true
                    Task { await watch.putAway(); putting = false }
                } label: {
                    NIIcon("x", size: 18).foregroundStyle(NI.foreground).frame(width: 44, height: 40).contentShape(Rectangle().inset(by: -4))
                }
                .buttonStyle(.niPress)
                .disabled(putting)
                .accessibilityLabel("Put it away")
            }
            .padding(.leading, 12)
            .frame(height: 40)
        }
        .frame(width: Self.width)
        .background(NI.raise)
        .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
        .niRaised(RoundedRectangle(cornerRadius: 18, style: .continuous))
    }
}

/// Who has the browser now: a dot and a few words.
struct BrowserDriver: View {
    var short = false
    @ObservedObject private var watch = BrowserWatch.shared
    @ObservedObject private var needs = NeedsYou.shared
    @ObservedObject private var agent = OwnAgent.shared

    private var words: String {
        if watch.driving { return "You’re driving" }
        if watch.asked != nil { return short ? "Needs you" : "\(agent.name) needs you to sign in" }
        return watch.place.state.busy ? "\(agent.name) is working" : "Nothing going on"
    }
    private var color: Color {
        if watch.driving { return NI.agent }
        if watch.asked != nil { return NI.Ink.amber }
        return watch.place.state.busy ? NI.Ink.green : NI.quiet
    }

    var body: some View {
        HStack(spacing: 7) {
            Circle().fill(color).frame(width: 8, height: 8).accessibilityHidden(true)
            Text(words).ni(.caption).foregroundStyle(NI.quiet).lineLimit(1)
        }
    }
}

/// What stands where the picture will be.
struct BrowserWaits: View {
    let picture: BrowserWatch.Picture
    var small = false
    @ObservedObject private var agent = OwnAgent.shared

    private var words: String? {
        switch picture {
        case .live: nil
        case .waking: small ? "Waking up" : "Waking \(agent.name)’s browser"
        case .off, .connecting: "Connecting"
        case .asleep: small ? "Asleep" : "The browser is asleep."
        case .failed(let why): small ? "No picture" : why
        }
    }

    var body: some View {
        if let words {
            VStack(spacing: 12) {
                Text(words).ni(small ? .caption : .sub).foregroundStyle(NI.quiet).multilineTextAlignment(.center)
                if !small {
                    switch picture {
                    case .asleep: Button("Wake it") { BrowserWatch.shared.wake() }.buttonStyle(.niSmall())
                    case .failed: Button("Try again") { BrowserWatch.shared.wake() }.buttonStyle(.niSmall())
                    default: EmptyView()
                    }
                }
            }
            .padding(.horizontal, small ? 10 : 24)
        }
    }
}

/// The line that stands for a browser that was put away while the agent goes on in it.
struct BrowserBar: View {
    @ObservedObject private var watch = BrowserWatch.shared
    @ObservedObject private var agent = OwnAgent.shared

    var body: some View {
        if watch.place.line {
            HStack(spacing: 8) {
                Button { watch.open() } label: {
                    HStack(spacing: 10) {
                        iOSAgentOrb(status: .working, size: 28).accessibilityHidden(true)
                        VStack(alignment: .leading, spacing: 0) {
                            Text("\(agent.name) is in the browser").ni(.head).lineLimit(1)
                            Text(watch.driving ? "You’re driving" : "Working").ni(.caption).foregroundStyle(NI.quiet).lineLimit(1)
                        }
                        Spacer(minLength: 0)
                    }
                    .foregroundStyle(NI.foreground)
                    .frame(maxHeight: .infinity)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.niPress)
                .accessibilityHint("Opens the browser")
                Button("Show it") { watch.show() }.buttonStyle(.niSmall())
            }
            .padding(.leading, 12)
            .padding(.trailing, 10)
            .frame(height: 56)
            .niRaised(Capsule())
        }
    }
}

/// On the agent's page, while it is at work in the browser. The live picture stays in the window.
struct BrowserCard: View {
    @ObservedObject private var watch = BrowserWatch.shared

    var body: some View {
        if watch.place.state.isUp, watch.place.state.busy || watch.driving || watch.asked != nil {
            Button { watch.open() } label: {
                HStack(spacing: 14) {
                    NIIcon("globe", size: 21).foregroundStyle(NI.quiet).frame(width: 44, height: 44)
                        .background(NI.raise, in: RoundedRectangle(cornerRadius: 11, style: .continuous))
                    VStack(alignment: .leading, spacing: 1) {
                        Text("In the browser").ni(.bodyMedium)
                        BrowserDriver()
                    }
                    Spacer(minLength: 0)
                    NIIcon("maximize-2", size: 18).foregroundStyle(NI.quiet)
                }
                .foregroundStyle(NI.foreground)
                .padding(8).padding(.trailing, 6)
                .background(NI.muted, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
                .padding(.vertical, 8)
            }
            .buttonStyle(.niPress)
        }
    }
}
