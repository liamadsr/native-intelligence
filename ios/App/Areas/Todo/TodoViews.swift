import SwiftUI

/// One to-do in a list: its box, what it is, and a small line under it. The box ticks it, the words open it.
struct TodoLine: View {
    let title: String
    var detail: String?
    var late = false
    var checked = false
    var tick: (() -> Void)?
    var open: (() -> Void)?
    /// The line under it.
    var line = true

    var body: some View {
        HStack(alignment: .top, spacing: 0) {
            Button { tick?() } label: {
                NICheckbox(checked: checked)
                    .padding(.trailing, 13)
                    .padding(.vertical, 12)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.niPress)
            .disabled(tick == nil)
            .accessibilityLabel(title)
            .accessibilityValue(checked ? "Done" : "Not done")
            Button { open?() } label: {
                VStack(alignment: .leading, spacing: 1) {
                    Text(title).ni(.body).multilineTextAlignment(.leading)
                    if let detail { Text(detail).ni(.small).foregroundStyle(late ? NI.Ink.red : NI.quiet) }
                }
                .foregroundStyle(checked ? NI.quiet : NI.foreground)
                .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                .padding(.vertical, 8)
                .contentShape(Rectangle())
            }
            .buttonStyle(.niPress)
            .disabled(open == nil)
        }
        .overlay(alignment: .bottom) { if line { NI.line.frame(height: 1) } }
    }
}

extension TodoLine {
    /// One of the person's own.
    init(todo: Action, detail: String? = nil) {
        let late = todo.dueAt.map { $0 < Calendar.current.startOfDay(for: .now) } ?? false
        self.init(title: todo.title, detail: detail ?? todo.dueAt.map { TodoRules.day($0, allDay: todo.allDay) }, late: late && todo.status != .completed,
                  checked: todo.status == .completed,
                  tick: { Task { if todo.status == .completed { await MyTodos.shared.reopen(todo) } else { await MyTodos.shared.finish(todo) } } },
                  open: { AppRouter.shared.open(.todo(.action(id: todo.id))) })
    }
}

/// A raised card with the agent at its start: something to press that hands the agent a thing to do.
struct AgentCard<Trail: View>: View {
    let status: iOSAgentOrb.Status
    let title: String
    let detail: String
    let action: () -> Void
    @ViewBuilder var trail: Trail

    var body: some View {
        Button(action: action) {
            HStack(spacing: 14) {
                iOSAgentOrb(status: status, size: 28)
                VStack(alignment: .leading, spacing: 1) {
                    Text(title).ni(.bodyStrong)
                    Text(detail).ni(.small).foregroundStyle(NI.quiet)
                }
                .multilineTextAlignment(.leading)
                .frame(maxWidth: .infinity, alignment: .leading)
                trail
            }
            .foregroundStyle(NI.foreground)
            .padding(.leading, 14).padding(.trailing, 16).padding(.vertical, 12)
            .niRaised(RoundedRectangle(cornerRadius: 24, style: .continuous))
        }
        .buttonStyle(.niPress)
        .accessibilityElement(children: .combine)
    }
}

/// A small rounded fact about a thing, which opens or changes it.
struct FactChip: View {
    let icon: String
    let text: String
    var action: (() -> Void)?

    var body: some View {
        Button { action?() } label: {
            HStack(spacing: 6) {
                NIIcon(icon, size: 15)
                Text(text).font(.ni(14)).lineLimit(1)
            }
            .foregroundStyle(NI.foreground)
            .padding(.horizontal, 12)
            .frame(minHeight: 32)
            .background(NI.tintHover, in: Capsule())
            .padding(.vertical, 6)
            .contentShape(Rectangle())
        }
        .buttonStyle(.niPress)
        .disabled(action == nil)
    }
}

/// Things in a line that go on to the next when it is full.
struct Wrapped: Layout {
    var spacing: CGFloat = 8
    var lines: CGFloat = 0

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let spots = place(subviews, width: proposal.width ?? .infinity)
        return CGSize(width: proposal.width ?? spots.map(\.maxX).max() ?? 0, height: spots.map(\.maxY).max() ?? 0)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        for (view, spot) in zip(subviews, place(subviews, width: bounds.width)) {
            view.place(at: CGPoint(x: bounds.minX + spot.minX, y: bounds.minY + spot.minY), proposal: ProposedViewSize(spot.size))
        }
    }

    private func place(_ views: Subviews, width: CGFloat) -> [CGRect] {
        var x: CGFloat = 0, y: CGFloat = 0, tall: CGFloat = 0
        return views.map { view in
            var size = view.sizeThatFits(.unspecified)
            size.width = min(size.width, width)
            if x > 0, x + size.width > width { x = 0; y += tall + lines; tall = 0 }
            defer { x += size.width + spacing; tall = max(tall, size.height) }
            return CGRect(origin: CGPoint(x: x, y: y), size: size)
        }
    }
}

/// A step of a job: a mark, what it was, and a small line.
struct WorkStepLine<Mark: View>: View {
    let text: String
    var detail: String?
    var quiet = false
    var gap: CGFloat = 14
    @ViewBuilder var mark: Mark

    var body: some View {
        HStack(alignment: .top, spacing: gap) {
            mark.frame(width: 20, height: 23)
            VStack(alignment: .leading, spacing: 1) {
                Text(text).ni(.body).foregroundStyle(quiet ? NI.quiet : NI.foreground)
                if let detail { Text(detail).ni(.small).foregroundStyle(NI.quiet) }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.vertical, 8)
        .accessibilityElement(children: .combine)
    }
}

/// A page with its main buttons standing over the message box.
struct PageWithButtons<Trailing: View, Buttons: View, Content: View>: View {
    var title = ""
    var ask: NIAsk?
    @ViewBuilder var trailing: Trailing
    @ViewBuilder var buttons: Buttons
    @ViewBuilder var content: Content

    var body: some View {
        NIPageFrame(leading: .back, ask: ask) { NIBarTitle(title) } trailing: { trailing } content: {
            ScrollView {
                VStack(alignment: .leading, spacing: 0) { content }
                    .foregroundStyle(NI.foreground)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 20).padding(.top, 6).padding(.bottom, 20)
            }
            .scrollIndicators(.hidden)
            .scrollDismissesKeyboard(.interactively)
            .safeAreaInset(edge: .bottom, spacing: 0) {
                HStack(spacing: 10) { buttons }
                    .padding(.horizontal, 14).padding(.top, 10).padding(.bottom, 2)
                    .background(NI.background)
            }
        }
        .onAppear { Toasts.shared.overButtons += 1 }
        .onDisappear { Toasts.shared.overButtons -= 1 }
    }
}
