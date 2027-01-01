import SwiftUI
import UIKit

/// What a page's message box is for: its quiet words, what the agent is told about the page, and,
/// where the words don't go to the agent (a team channel, a text message), who takes them.
struct NIAsk {
    var placeholder = "Message"
    /// Told to the agent with the words, so "move it to 11" on an event's page means that event.
    var context: String?
    /// Whether the box offers a talk with the agent. Off where the words go to a person.
    var talk = true
    /// Whether the plus is there.
    var plus = true
    var submit: (@MainActor (String) async -> Bool)?
    /// Whether `submit` also takes the photos, files and meetings on the box.
    var takesFiles = false
    /// The message the next words answer, on the box until it is taken off.
    var reply: MessageReply?
    /// The conversation the box belongs to, where words taken back from it return.
    var chat: iOSEveChatViewModel?
}

/// The top bar: something round at its start, a title or the agent's face, round buttons at its end.
struct NITopBar<Center: View, Trailing: View>: View {
    enum Leading { case menu, back, close, none }
    var leading: Leading = .back
    /// Instead of going away at once.
    var leave: (() -> Void)?
    @ViewBuilder var center: Center
    @ViewBuilder var trailing: Trailing
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        ZStack {
            center.frame(maxWidth: .infinity).padding(.horizontal, 60)
            HStack(spacing: 8) {
                switch leading {
                case .menu: NIRoundButton(icon: "panel-left", label: "Everything") { AppRouter.shared.open(.menu) }
                case .back: NIRoundButton(icon: "chevron-left", label: "Back") { dismiss() }
                case .close: NIRoundButton(icon: "x", label: "Close") { if let leave { leave() } else { dismiss() } }
                case .none: Color.clear.frame(width: 44, height: 44)
                }
                Spacer(minLength: 0)
                trailing
            }
        }
        .frame(minHeight: 52)
        .padding(.horizontal, 16)
        .padding(.bottom, 8)
        .background(NI.background)
    }
}

/// A page: the top bar, what it holds, and the message box at the bottom.
struct NIPage<Center: View, Trailing: View, Content: View>: View {
    var leading: NITopBar<Center, Trailing>.Leading = .back
    var ask: NIAsk?
    var tabs = false
    /// Pull to refresh.
    var refresh: (@MainActor () async -> Void)?
    @ViewBuilder var center: Center
    @ViewBuilder var trailing: Trailing
    @ViewBuilder var content: Content

    var body: some View {
        NIPageFrame(leading: leading, ask: ask, tabs: tabs) { center } trailing: { trailing } content: {
            let scroll = ScrollView {
                VStack(alignment: .leading, spacing: 0) { content }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 20)
                    .padding(.top, 6)
                    .padding(.bottom, 20)
            }
            .scrollIndicators(.hidden)
            .scrollDismissesKeyboard(.interactively)
            if let refresh {
                scroll.refreshable { await refresh() }
                    // What the agent was asked here may have changed the page.
                    .onReceive(AskAnywhere.shared.$answer.dropFirst()) { answer in if answer == nil { Task { await refresh() } } }
                    .onReceive(ChatSessionStore.shared.general.$isProcessing.dropFirst().removeDuplicates()) { busy in
                        if !busy, AgentCall.shared.isOn { Task { await refresh() } }
                    }
            } else { scroll }
        }
    }
}

extension NIPage where Center == NIBarTitle {
    init(_ title: String, leading: NITopBar<Center, Trailing>.Leading = .back, ask: NIAsk? = nil, tabs: Bool = false,
         refresh: (@MainActor () async -> Void)? = nil,
         @ViewBuilder trailing: () -> Trailing, @ViewBuilder content: () -> Content) {
        self.init(leading: leading, ask: ask, tabs: tabs, refresh: refresh, center: { NIBarTitle(title) }, trailing: trailing, content: content)
    }
}

extension NIPage where Center == NIBarTitle, Trailing == EmptyView {
    init(_ title: String, leading: NITopBar<Center, Trailing>.Leading = .back, ask: NIAsk? = nil, tabs: Bool = false,
         refresh: (@MainActor () async -> Void)? = nil, @ViewBuilder content: () -> Content) {
        self.init(leading: leading, ask: ask, tabs: tabs, refresh: refresh, center: { NIBarTitle(title) }, trailing: { EmptyView() }, content: content)
    }
}

struct NIBarTitle: View {
    let text: String
    init(_ text: String) { self.text = text }
    var body: some View { Text(text).ni(.bar).lineLimit(1).foregroundStyle(NI.foreground).accessibilityAddTraits(.isHeader) }
}

/// The frame of a page whose middle scrolls in its own way (the conversation, a map).
struct NIPageFrame<Center: View, Trailing: View, Content: View>: View {
    var leading: NITopBar<Center, Trailing>.Leading = .back
    var ask: NIAsk?
    var tabs = false
    @ViewBuilder var center: Center
    @ViewBuilder var trailing: Trailing
    @ViewBuilder var content: Content

    var body: some View {
        content
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
            .safeAreaInset(edge: .top, spacing: 0) {
                NITopBar(leading: leading) { center } trailing: { trailing }
            }
            .safeAreaInset(edge: .bottom, spacing: 0) {
                if ask != nil || tabs { NIDock(ask: ask, tabs: tabs) } else { CallOnlyDock() }
            }
            .background(NI.background.ignoresSafeArea())
            .toolbar(.hidden, for: .navigationBar)
    }
}

extension View {
    /// Asks before typed words are thrown away.
    func asksBeforeLeaving(_ asking: Binding<Bool>, leave: @escaping () -> Void) -> some View {
        confirmationDialog("Leave without keeping your changes?", isPresented: asking, titleVisibility: .visible) {
            Button("Throw them away", role: .destructive, action: leave)
            Button("Go on typing", role: .cancel) {}
        }
    }
}

/// A page without a message box still has the call on it, to mute or end.
private struct CallOnlyDock: View {
    @ObservedObject private var call = AgentCall.shared
    var body: some View { if call.isOn { NIDock(ask: nil) } }
}

// MARK: - Sheets

/// A sheet of the design: as tall as what it holds, with a grabber, over a dimmed page.
struct NISheet<Content: View>: View {
    @ViewBuilder var content: Content
    @State private var height: CGFloat = 320

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) { content }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 20)
                .padding(.top, 33)
                .padding(.bottom, 12)
                .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 }
        }
        .scrollBounceBehavior(.basedOnSize)
        .scrollIndicators(.hidden)
        .overlay(alignment: .top) {
            Capsule().fill(NI.tintActive).frame(width: 36, height: 5).padding(.top, 14).accessibilityHidden(true)
        }
        .foregroundStyle(NI.foreground)
        .presentationDetents([.height(height)])
        .presentationDragIndicator(.hidden)
        .presentationCornerRadius(32)
        .presentationBackground(NI.raise)
    }
}

/// A row of a sheet that does one thing.
struct NISheetRow: View {
    let icon: String
    let title: String
    var detail: String?
    var danger = false
    /// The last row has no line under it.
    var line = true
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            NIRow(title: title, detail: detail.map(Text.init), line: line) {
                NIIcon(icon, size: 22).foregroundStyle(danger ? NI.Ink.red : NI.foreground)
            }
        }
        .buttonStyle(.niPress)
    }
}

// MARK: - Swipe back

/// The app draws its own top bar, and hiding the system's one turns off the swipe from the left edge: this keeps it.
extension UINavigationController: @retroactive UIGestureRecognizerDelegate {
    override open func viewDidLoad() {
        super.viewDidLoad()
        interactivePopGestureRecognizer?.delegate = self
    }

    public func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
        viewControllers.count > 1
    }
}
