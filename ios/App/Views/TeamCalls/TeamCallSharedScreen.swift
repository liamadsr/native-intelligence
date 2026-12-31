import Combine
import SwiftUI
import UIKit

/// The screen somebody shows, in the call's page. Two fingers look closer; two taps go in and out.
struct SharedScreen: View {
    let tile: TeamCallTile
    @ObservedObject var session: TeamCallSession
    let onBack: () -> Void

    var body: some View {
        CloserLook { TeamCallVideo(tile: tile, session: session) }
            .background(NI.dyn(0x3B3B40, 0x3B3B40))
            .clipShape(RoundedRectangle(cornerRadius: 26, style: .continuous))
            .sharedScreenMarks(tile, onBack: onBack)
    }
}

/// The same, over the whole phone while it is held on its side.
struct SidewaysScreen: View {
    let tile: TeamCallTile
    @ObservedObject var session: TeamCallSession
    let angle: Angle
    let onBack: () -> Void

    var body: some View {
        GeometryReader { box in
            CloserLook { TeamCallVideo(tile: tile, session: session) }
                .sharedScreenMarks(tile, onBack: onBack)
                .padding(.horizontal, 44)
                .padding(.vertical, 6)
                .frame(width: box.size.height, height: box.size.width)
                .rotationEffect(angle)
                .position(x: box.size.width / 2, y: box.size.height / 2)
        }
        .background(.black)
        .ignoresSafeArea()
        .accessibilityAddTraits(.isModal)
    }
}

private extension View {
    func sharedScreenMarks(_ tile: TeamCallTile, onBack: @escaping () -> Void) -> some View {
        overlay(alignment: .bottomLeading) {
            TeamCallNameTag(name: tile.isLocal ? "Your screen" : "\(TeamCallText.first(tile.name))’s screen", muted: false, small: false)
                .padding(10).allowsHitTesting(false)
        }
        .overlay(alignment: .topTrailing) {
            TeamCallGlassButton(icon: "minimize-2", label: "Back to everyone", action: onBack).padding(6)
        }
    }
}

/// Lets fingers look closer at what it holds, and move about in it.
private struct CloserLook<Content: View>: View {
    @ViewBuilder let content: Content
    @State private var zoom = TeamCallZoom()
    @State private var pinchFrom: Double?
    @State private var dragFrom: CGPoint?

    var body: some View {
        GeometryReader { box in
            content
                .frame(width: box.size.width, height: box.size.height)
                .scaleEffect(zoom.scale)
                .offset(x: zoom.x, y: zoom.y)
                .contentShape(Rectangle())
                .gesture(pinch(box.size).simultaneously(with: drag(box.size)))
                .simultaneousGesture(SpatialTapGesture(count: 2).onEnded { tap in
                    withAnimation(.easeOut(duration: 0.2)) { look(zoom.isClose ? 1 : 2.5, at: tap.location, box.size) }
                })
                .accessibilityElement()
                .accessibilityLabel("The shared screen")
                .accessibilityZoomAction { action in
                    let by = action.direction == .zoomIn ? 1.5 : 1 / 1.5
                    look(zoom.scale * by, at: CGPoint(x: box.size.width / 2, y: box.size.height / 2), box.size)
                }
        }
        .clipped()
    }

    private func look(_ scale: Double, at point: CGPoint, _ size: CGSize) {
        zoom.zoom(to: scale, px: point.x - size.width / 2, py: point.y - size.height / 2, width: size.width, height: size.height)
    }

    private func pinch(_ size: CGSize) -> some Gesture {
        MagnifyGesture()
            .onChanged { change in
                let from = pinchFrom ?? zoom.scale
                pinchFrom = from
                dragFrom = nil
                look(from * change.magnification, at: change.startLocation, size)
            }
            .onEnded { _ in pinchFrom = nil }
    }

    private func drag(_ size: CGSize) -> some Gesture {
        DragGesture()
            .onChanged { change in
                guard zoom.isClose, pinchFrom == nil else { return }
                let from = dragFrom ?? CGPoint(x: zoom.x - change.translation.width, y: zoom.y - change.translation.height)
                dragFrom = from
                zoom.move(toX: from.x + change.translation.width, y: from.y + change.translation.height, width: size.width, height: size.height)
            }
            .onEnded { _ in dragFrom = nil }
    }
}

/// Which way the phone is held, while a screen is shown. The app itself stays upright: only the shared
/// screen turns. Held upright by the phone's own lock, it never turns.
@MainActor
final class PhoneTurn: ObservableObject {
    static let shared = PhoneTurn()
    @Published private(set) var angle: Angle?
    private var isPreview = false

    /// Follows the phone until cancelled.
    func watch(_ wanted: Bool) async {
        guard !isPreview else { return }
        guard wanted, UIDevice.current.userInterfaceIdiom == .phone else { angle = nil; return }
        UIDevice.current.beginGeneratingDeviceOrientationNotifications()
        defer { UIDevice.current.endGeneratingDeviceOrientationNotifications() }
        turned()
        for await _ in NotificationCenter.default.notifications(named: UIDevice.orientationDidChangeNotification).map({ _ in () }) { turned() }
    }

    private func turned() {
        let next: Angle? = switch UIDevice.current.orientation {
        case .landscapeLeft: .degrees(90)
        case .landscapeRight: .degrees(-90)
        // Flat on a table says nothing of how it is read.
        case .faceUp, .faceDown, .unknown: angle
        default: nil
        }
        if next != angle { withAnimation(.easeInOut(duration: 0.25)) { angle = next } }
    }

    #if DEBUG
    func setPreview(_ angle: Angle) {
        isPreview = true
        self.angle = angle
    }
    #endif
}
