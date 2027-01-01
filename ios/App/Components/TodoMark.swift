import MarkdownUI
import SwiftUI

/// The box of a to-do: the same one the web app draws (web/src/styles/todo-checkbox.css),
/// read-only on the phone. As tall as one line of its words, so it stands level with the first.
struct TodoMark: View {
    let isDone: Bool
    /// One em: the size of the words beside it.
    @ScaledMetric private var em: CGFloat

    init(isDone: Bool, textSize: CGFloat = 17, relativeTo style: Font.TextStyle = .body) {
        self.isDone = isDone
        _em = ScaledMetric(wrappedValue: textSize, relativeTo: style)
    }

    var body: some View {
        // The empty letter gives the mark the height and baseline of a line of text.
        Text(verbatim: "\u{200B}")
            .frame(width: em * 1.125)
            .overlay {
                box.frame(width: em * 1.125, height: em * 1.125)
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(isDone ? "Done" : "Not done")
    }

    private var box: some View {
        let shape = RoundedRectangle(cornerRadius: em * 0.3, style: .circular)
        return ZStack {
            if isDone {
                shape.fill(Color(.secondaryLabel))
                TodoTick()
                    .stroke(
                        Color(.systemBackground),
                        style: StrokeStyle(lineWidth: em * 0.125, lineCap: .round, lineJoin: .round)
                    )
            } else {
                shape.strokeBorder(Color(.secondaryLabel), lineWidth: max(1.5, em * 0.09))
            }
        }
    }
}

/// The tick, in the web app's 18-point drawing.
private struct TodoTick: Shape {
    func path(in rect: CGRect) -> Path {
        func point(_ x: CGFloat, _ y: CGFloat) -> CGPoint {
            CGPoint(x: rect.minX + rect.width * x / 18, y: rect.minY + rect.height * y / 18)
        }
        var path = Path()
        path.move(to: point(4.9, 9.4))
        path.addLine(to: point(7.8, 12.2))
        path.addLine(to: point(13.1, 6.2))
        return path
    }
}

/// Whether a list item is a done to-do, told by its mark to the item around it:
/// MarkdownUI gives an item's style its words, not its state. The first mark is the
/// item's own; `TodoListItem` keeps those of the items inside it from passing.
private struct TodoDoneKey: PreferenceKey {
    static let defaultValue: Bool? = nil
    static func reduce(value: inout Bool?, nextValue: () -> Bool?) { value = value ?? nextValue() }
}

/// A list item whose words go gray once it's done; the items inside it keep their own color.
private struct TodoListItem: View {
    let label: BlockConfiguration.Label
    /// Nil for a plain item, which keeps the look it had.
    @State private var isDone: Bool?

    var body: some View {
        label
            .markdownTextStyle { ForegroundColor(isDone == true ? Color(.secondaryLabel) : nil) }
            .markdownMargin(top: isDone == nil ? nil : .em(0.375), bottom: nil)
            .onPreferenceChange(TodoDoneKey.self) { isDone = $0 }
            .transformPreference(TodoDoneKey.self) { $0 = nil }
            // VoiceOver: the words, then whether they're done.
            .accessibilityElement(children: .contain)
    }
}

extension View {
    /// Draws the to-dos of the Markdown inside with the app's one box.
    func todoMarks() -> some View {
        markdownTaskListMarker(
            BlockStyle { configuration in
                TodoMark(isDone: configuration.isCompleted)
                    .preference(key: TodoDoneKey.self, value: configuration.isCompleted)
                    .accessibilitySortPriority(-1)
            }
        )
        .markdownBlockStyle(\.listItem) { TodoListItem(label: $0.label) }
    }
}
