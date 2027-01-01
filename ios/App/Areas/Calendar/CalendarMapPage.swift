import MapKit
import SwiftUI

/// Where an event is, over the whole screen, and the way there in Maps. It asks for nobody's
/// location, so it can't say how long the way takes: Maps does.
struct CalendarMapPage: View {
    let place: String
    @State private var item: MKMapItem?
    @State private var missing = false
    @State private var camera: MapCameraPosition = .automatic
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL

    var body: some View {
        Map(position: $camera) {
            if let item {
                Annotation("", coordinate: item.location.coordinate, anchor: .bottom) { CalendarPin().accessibilityLabel(place) }
            }
        }
        .mapStyle(.standard(pointsOfInterest: .excludingAll))
        .ignoresSafeArea()
        .overlay(alignment: .topLeading) {
            NIRoundButton(icon: "chevron-left", label: "Back") { dismiss() }.padding(.leading, 16)
        }
        .overlay(alignment: .bottom) {
            NICardFrame {
                Text(place).ni(.card).lineLimit(3)
                if let line { Text(line).ni(.sub).foregroundStyle(NI.quiet).padding(.top, 2) }
                Button(missing ? "Look in Maps" : "Start in Maps", action: start).buttonStyle(.niPrimary).padding(.top, 14)
            }
            .padding(.horizontal, 14).padding(.bottom, 4)
        }
        .task { await find() }
    }

    private var line: String? {
        if missing { return "Maps couldn’t find this place." }
        guard let address = item?.address?.shortAddress, address != place else { return nil }
        return address
    }

    private func find() async {
        #if DEBUG
        if PreviewServer.on { return show(PreviewServer.madeUpPlace) }
        #endif
        let request = MKLocalSearch.Request()
        request.naturalLanguageQuery = place
        guard let found = try? await MKLocalSearch(request: request).start().mapItems.first else { missing = true; return }
        show(found)
    }

    private func show(_ found: MKMapItem) {
        item = found
        // The pin a little over the middle, clear of the card.
        var center = found.location.coordinate
        center.latitude -= 0.0025
        camera = .region(MKCoordinateRegion(center: center, latitudinalMeters: 1600, longitudinalMeters: 1600))
    }

    private func start() {
        if let item { item.openInMaps(launchOptions: [MKLaunchOptionsDirectionsModeKey: MKLaunchOptionsDirectionsModeDefault]); return }
        var parts = URLComponents(string: "https://maps.apple.com/")
        parts?.queryItems = [URLQueryItem(name: "q", value: place)]
        if let url = parts?.url { openURL(url) }
    }
}

/// The design's pin: a dark drop.
private struct CalendarPin: View {
    var body: some View {
        Canvas { context, size in
            let r = size.width / 2
            var drop = Path()
            drop.move(to: CGPoint(x: r, y: size.height))
            drop.addCurve(to: CGPoint(x: 0, y: r), control1: CGPoint(x: r * 0.6, y: size.height * 0.78), control2: CGPoint(x: 0, y: size.height * 0.6))
            drop.addArc(center: CGPoint(x: r, y: r), radius: r, startAngle: .degrees(180), endAngle: .degrees(0), clockwise: false)
            drop.addCurve(to: CGPoint(x: r, y: size.height), control1: CGPoint(x: size.width, y: size.height * 0.6), control2: CGPoint(x: r * 1.4, y: size.height * 0.78))
            context.fill(drop, with: .color(NI.foreground))
        }
        .frame(width: 40, height: 55)
    }
}
