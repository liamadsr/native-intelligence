import AVKit
import LiveKit
import SwiftUI

/// One person in the call: their camera, or their picture or letters.
struct TeamCallTileView: View {
    enum Look { case full, tile, strip, own }

    let tile: TeamCallTile
    @ObservedObject var session: TeamCallSession
    let look: Look
    /// They show their screen, and the person put it away: brings it back.
    var onSeeScreen: (() -> Void)?

    private var radius: CGFloat { look == .strip ? 20 : look == .own ? 22 : 26 }
    private var name: String { tile.isLocal ? "You" : look == .strip ? TeamCallText.first(tile.name) : tile.name }

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: radius, style: .continuous)
        // The tile's own shape sets its size; what it shows fills it and never pushes it.
        shape.fill(NI.muted)
            .overlay {
                if tile.hasVideo {
                    TeamCallVideo(tile: tile, session: session)
                } else {
                    TeamCallFace(id: tile.identity, name: tile.name, size: look == .strip ? 44 : look == .own ? 56 : 72)
                }
            }
            .clipShape(shape)
            .overlay(alignment: .bottomLeading) { TeamCallNameTag(name: name, muted: !tile.micOn, small: look == .strip).padding(look == .strip ? 6 : 10) }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel([tile.isLocal ? "You" : tile.name, tile.micOn ? nil : "muted", tile.speaking ? "talking" : nil].compactMap { $0 }.joined(separator: ", "))
            .overlay(alignment: .topTrailing) { flip }
            .overlay(alignment: .topLeading) { seeScreen }
            .overlay {
                if tile.speaking, look != .full {
                    RoundedRectangle(cornerRadius: radius + 5, style: .continuous).strokeBorder(NI.agent, lineWidth: 3).padding(-5)
                        .allowsHitTesting(false).accessibilityHidden(true)
                }
            }
            .animation(.easeOut(duration: 0.15), value: tile.speaking)
    }

    @ViewBuilder private var flip: some View {
        if tile.isLocal, tile.hasVideo, look != .strip {
            let small = look == .own
            TeamCallGlassButton(icon: "switch-camera", label: "Turn the camera around", size: small ? 36 : 40) { Task { await session.flipCamera() } }
                .padding(small ? 0 : 6)
        }
    }

    @ViewBuilder private var seeScreen: some View {
        if let onSeeScreen {
            Button(action: onSeeScreen) {
                HStack(spacing: 6) {
                    NIIcon("monitor-up", size: 16)
                    Text("See the screen").font(.ni(13, .semibold)).lineLimit(1)
                }
                .foregroundStyle(NI.foreground)
                .padding(.horizontal, 12)
                .frame(minHeight: 34)
                .background(NI.raise, in: Capsule())
                .frame(minHeight: 44)
                .contentShape(Rectangle())
            }
            .buttonStyle(.niPress)
            .padding(.leading, 10)
            .padding(.top, 5)
        }
    }
}

/// The agent, writing the call down.
struct TeamCallAgentTile: View {
    let name: String
    let small: Bool

    var body: some View {
        RoundedRectangle(cornerRadius: small ? 20 : 26, style: .continuous).fill(NI.muted)
            .overlay { iOSAgentOrb(status: .listening, size: small ? 44 : 84) }
            .overlay(alignment: .bottomLeading) {
                TeamCallNameTag(name: small ? name : "\(name), taking notes", muted: false, small: small).padding(small ? 6 : 10)
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("\(name), taking notes")
    }
}

struct TeamCallNameTag: View {
    let name: String
    let muted: Bool
    let small: Bool

    var body: some View {
        HStack(spacing: 5) {
            if muted { NIIcon("mic-off", size: small ? 12 : 14) }
            Text(name).font(.ni(small ? 12 : 13, .medium)).lineLimit(1)
        }
        .foregroundStyle(.white)
        .padding(.horizontal, small ? 7 : 10)
        .frame(minHeight: small ? 22 : 28)
        .background(.black.opacity(0.55), in: Capsule())
    }
}

/// A round button on a picture.
struct TeamCallGlassButton: View {
    let icon: String
    let label: String
    var size: CGFloat = 40
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            NIIcon(icon, size: 19).foregroundStyle(.white)
                .frame(width: size, height: size).background(.black.opacity(0.45), in: Circle())
                .frame(width: 44, height: 44).contentShape(Rectangle())
        }
        .buttonStyle(.niPress)
        .accessibilityLabel(label)
    }
}

/// Somebody's picture, or their letters.
struct TeamCallFace: View {
    let id: String
    let name: String
    let size: CGFloat

    var body: some View {
        if let url = TeamChatStore.shared.members[id]?.avatarUrl.flatMap(URL.init(string:)) {
            AsyncImage(url: url) { $0.resizable().scaledToFill() } placeholder: { NIAvatar(name: name, size: size) }
                .frame(width: size, height: size).clipShape(Circle()).accessibilityHidden(true)
        } else {
            NIAvatar(name: name, size: size)
        }
    }
}

/// Somebody's camera, or the screen they show.
struct TeamCallVideo: View {
    let tile: TeamCallTile
    @ObservedObject var session: TeamCallSession

    var body: some View {
        if let track = session.videoTrack(for: tile) {
            SwiftUIVideoView(track, layoutMode: tile.kind == .screen ? .fit : .fill,
                             mirrorMode: tile.isLocal && tile.kind == .person && session.cameraPosition == .front ? .mirror : .off)
        } else {
            #if DEBUG
            if session.isFixture { PreviewCallVideo(tile: tile) } else { waiting }
            #else
            waiting
            #endif
        }
    }

    private var waiting: some View { ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity) }
}

/// The system's list of where the sound goes (speaker, earpiece, Bluetooth). Its own icon is clear: the app draws one over it.
struct iOSAudioRoutePicker: UIViewRepresentable {
    func makeUIView(context _: Context) -> AVRoutePickerView {
        let view = AVRoutePickerView()
        view.prioritizesVideoDevices = false
        view.tintColor = .clear
        view.activeTintColor = .clear
        // The part that is pressed is a button inside, and it names itself after AirPlay.
        view.subviews.compactMap { $0 as? UIButton }.forEach { $0.accessibilityLabel = "Where the sound goes" }
        return view
    }

    func updateUIView(_: AVRoutePickerView, context _: Context) {}
}
