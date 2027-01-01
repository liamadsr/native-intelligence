import SwiftUI

/// The agent's browser, large: to watch, to drive, and to sign in where the agent can't.
struct BrowserPage: View {
    @ObservedObject private var watch = BrowserWatch.shared
    @ObservedObject private var needs = NeedsYou.shared
    @ObservedObject private var agent = OwnAgent.shared
    @ObservedObject private var router = AppRouter.shared
    @State private var typing = false
    /// How far the finger has gone already.
    @State private var went: CGSize = .zero
    @State private var sideways: Bool?

    private var name: String { agent.name }
    private var ask: NIAsk? {
        watch.driving ? nil : NIAsk(placeholder: "Tell \(name) what to look for", context: "The person is watching your browser, and says what to do in it")
    }

    var body: some View {
        content
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
            .safeAreaInset(edge: .top, spacing: 0) { bar }
            .safeAreaInset(edge: .bottom, spacing: 0) {
                if watch.driving { pair } else { NIDock(ask: ask) }
            }
            .background(NI.background.ignoresSafeArea())
            .toolbar(.hidden, for: .navigationBar)
            .onAppear { watch.pageShown(true) }
            .onDisappear { watch.pageShown(false); typing = false }
            .onChange(of: watch.driving) { _, on in if !on { typing = false } }
    }

    private var bar: some View {
        NITopBar(leading: .none) {
            VStack(spacing: 0) {
                NIBarTitle("\(name)’s browser")
                BrowserDriver()
            }
        } trailing: {
            NIRoundButton(icon: "x", label: "Put it away") { Task { await watch.putAway() } }.disabled(watch.turning)
        }
        .overlay(alignment: .topLeading) {
            NIRoundButton(icon: "minimize-2", label: "Make it small") { router.back() }.padding(.leading, 16).padding(.top, 4)
        }
    }

    private var content: some View {
        VStack(spacing: 14) {
            if let card = watch.driving ? watch.signingIn : watch.asked {
                let after = watch.driving ? "Press Done when you’re signed in, and \(name) carries on." : "\(name) never types a password. Take the browser, sign in, and \(name) carries on."
                Text("\(Text("Sign in to \(card.site) below.").font(.ni(16, .semibold))) \(after)")
                    .ni(.body).foregroundStyle(NI.foreground)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            picture
            if watch.driving, watch.signingIn == nil, !typing {
                Text("\(name) waits until you hand it back.").ni(.sub).foregroundStyle(NI.quiet)
            } else if !watch.driving {
                let card = watch.asked
                Button { Task { await watch.takeOver(for: card) } } label: {
                    HStack(spacing: 8) { NIIcon("mouse-pointer-2", size: 19); Text(card == nil ? "Take over" : "Sign in") }
                }
                .buttonStyle(.niSecond)
                .disabled(watch.turning || watch.picture != .live)
                .opacity(watch.picture == .live ? 1 : 0.4)
            }
        }
        .padding(.horizontal, 18)
        .padding(.top, 6)
    }

    // MARK: - The picture

    private var picture: some View {
        ZStack {
            NI.muted
            BrowserPicture(screen: watch.screen, here: watch.fullShowing).allowsHitTesting(false).opacity(watch.picture == .live ? 1 : 0)
            if watch.driving, watch.picture == .live { hands }
            BrowserWaits(picture: watch.picture)
            BrowserKeyboard(up: $typing) { watch.screen.type($0) }.frame(width: 1, height: 1).opacity(0.01).allowsHitTesting(false).accessibilityHidden(true)
        }
        .modifier(PictureShape(tall: watch.driving))
        .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
        .overlay { RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(NI.fieldLine, lineWidth: 1) }
        .accessibilityElement(children: .contain)
    }

    /// A press presses, up and down scrolls, and sideways shows the rest of the page.
    private var hands: some View {
        Color.clear
            .contentShape(Rectangle())
            .gesture(SpatialTapGesture().onEnded { watch.screen.tap($0.location) })
            .gesture(DragGesture(minimumDistance: 8)
                .onChanged { move in
                    let across = sideways ?? (abs(move.translation.width) > abs(move.translation.height))
                    sideways = across
                    if across { watch.screen.slide(by: move.translation.width - went.width) }
                    else { watch.screen.scroll(move.startLocation, by: move.translation.height - went.height) }
                    went = move.translation
                }
                .onEnded { _ in went = .zero; sideways = nil })
            .accessibilityElement()
            .accessibilityLabel("The website, as a picture")
            .accessibilityHint("Press where you would press on the page. Drag to scroll.")
            .accessibilityAddTraits(.allowsDirectInteraction)
    }

    // MARK: - The buttons while the person drives

    private var pair: some View {
        HStack(spacing: 10) {
            Button { typing.toggle() } label: {
                HStack(spacing: 8) { NIIcon("keyboard", size: 19); Text("Keyboard") }
            }
            .buttonStyle(.niSecond)
            .frame(maxWidth: watch.signingIn == nil ? 156 : .infinity)
            .disabled(watch.picture != .live)
            .accessibilityValue(typing ? "Up" : "")
            Button(watch.signingIn == nil ? "Hand back to \(name)" : "Done") { Task { await handBack() } }
                .buttonStyle(.niPrimary)
                .lineLimit(1)
                .minimumScaleFactor(0.8)
                .disabled(watch.turning)
        }
        .padding(.horizontal, 14).padding(.top, 10).padding(.bottom, typing ? 8 : 2)
        .background(NI.background)
    }

    private func handBack() async {
        let signedIn = watch.signingIn != nil
        if await watch.handBack() { Toasts.shared.show(signedIn ? "\(name) carries on from here" : "\(name) is driving again") }
    }
}

/// The whole screen of the browser while the person watches; as tall as there is room for while they drive.
private struct PictureShape: ViewModifier {
    let tall: Bool
    func body(content: Content) -> some View {
        if tall { content.frame(maxWidth: .infinity, minHeight: 140, maxHeight: 430) } else { content.aspectRatio(1.6, contentMode: .fit) }
    }
}
