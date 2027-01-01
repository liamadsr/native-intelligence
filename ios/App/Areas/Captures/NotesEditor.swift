import SwiftUI
import UIKit

/// Lets the bar over the keyboard reach the text that is being written.
@MainActor
final class NotesTyping: ObservableObject {
    fileprivate weak var writer: NotesEditor.Writer?
    func mark(_ mark: CapturesRules.Mark) { writer?.mark(mark) }
    func end() { writer?.view?.resignFirstResponder() }
}

/// The person's notes as they look when written: a heading is bold and a list has dots. What is kept is markdown,
/// the form the website and the notes' writer read.
struct NotesEditor: UIViewRepresentable {
    @Binding var text: String
    let typing: NotesTyping

    func makeCoordinator() -> Writer { Writer(text: $text) }

    func makeUIView(context: Context) -> UITextView {
        let view = UITextView()
        view.delegate = context.coordinator
        view.backgroundColor = .clear
        view.isScrollEnabled = false
        view.textContainerInset = .zero
        view.textContainer.lineFragmentPadding = 0
        view.tintColor = UIColor(NI.agent)
        view.accessibilityLabel = "Your notes"
        view.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        context.coordinator.view = view
        typing.writer = context.coordinator
        context.coordinator.show(text, at: nil)
        DispatchQueue.main.async { view.becomeFirstResponder() }
        return view
    }

    func updateUIView(_ view: UITextView, context: Context) {
        context.coordinator.text = $text
        if context.coordinator.kept != text { context.coordinator.show(text, at: view.selectedRange) }
    }

    func sizeThatFits(_ proposal: ProposedViewSize, uiView: UITextView, context: Context) -> CGSize? {
        guard let width = proposal.width, width.isFinite else { return nil }
        return CGSize(width: width, height: max(uiView.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude)).height, 260))
    }

    @MainActor
    final class Writer: NSObject, UITextViewDelegate {
        var text: Binding<String>
        weak var view: UITextView?
        /// The markdown last shown.
        private(set) var kept = ""

        init(text: Binding<String>) { self.text = text }

        // A dot stands for a list's dash. Both are as long, so places in the two texts are the same.
        private static func shown(_ markdown: String) -> String { markdown.replacingOccurrences(of: #"(?m)^( *)- "#, with: "$1• ", options: .regularExpression) }
        private static func written(_ shown: String) -> String { shown.replacingOccurrences(of: #"(?m)^( *)• "#, with: "$1- ", options: .regularExpression) }

        func show(_ markdown: String, at range: NSRange?) {
            guard let view else { return }
            kept = markdown
            let look = NSMutableAttributedString(string: Self.shown(markdown))
            Self.style(look)
            view.attributedText = look
            view.typingAttributes = Self.plain
            if let range { view.selectedRange = NSRange(location: min(range.location, look.length), length: min(range.length, max(look.length - range.location, 0))) }
            else { view.selectedRange = NSRange(location: look.length, length: 0) }
        }

        func textViewDidChange(_ view: UITextView) {
            // A word being put together (Japanese, an accent) is left alone until it is whole.
            guard view.markedTextRange == nil else { return }
            var now = Self.written(view.text)
            let before = now.utf16.count
            iOSMarkdownToolbar.continueLists(in: &now, oldText: kept)
            var place = view.selectedRange
            place.location = max(place.location + now.utf16.count - before, 0)
            show(now, at: place)
            text.wrappedValue = now
        }

        func mark(_ mark: CapturesRules.Mark) {
            guard let view else { return }
            let words = Self.written(view.text), chosen = view.selectedRange
            let start = String.Index(utf16Offset: chosen.location, in: words), end = String.Index(utf16Offset: chosen.location + chosen.length, in: words)
            let made = CapturesRules.mark(mark, words, from: words.distance(from: words.startIndex, to: start), to: words.distance(from: words.startIndex, to: end))
            let first = made.text.index(made.text.startIndex, offsetBy: made.start).utf16Offset(in: made.text)
            let last = made.text.index(made.text.startIndex, offsetBy: made.end).utf16Offset(in: made.text)
            show(made.text, at: NSRange(location: first, length: last - first))
            text.wrappedValue = made.text
        }

        private static func font(_ name: String, _ size: CGFloat) -> UIFont {
            UIFontMetrics(forTextStyle: .body).scaledFont(for: UIFont(name: name, size: size) ?? .systemFont(ofSize: size))
        }

        private static var plain: [NSAttributedString.Key: Any] {
            let lines = NSMutableParagraphStyle()
            lines.lineSpacing = 4
            return [.font: font("NIInter-Regular", 17), .foregroundColor: UIColor(NI.foreground), .paragraphStyle: lines]
        }

        private static func style(_ text: NSMutableAttributedString) {
            let whole = NSRange(location: 0, length: text.length)
            text.setAttributes(plain, range: whole)
            func each(_ pattern: String, _ act: (NSTextCheckingResult) -> Void) {
                (try? NSRegularExpression(pattern: pattern, options: .anchorsMatchLines))?.enumerateMatches(in: text.string, range: whole) { found, _, _ in if let found { act(found) } }
            }
            // The marks stay in the text, too small to see, so what is typed is what is kept.
            let hidden: [NSAttributedString.Key: Any] = [.font: UIFont.systemFont(ofSize: 0.1), .foregroundColor: UIColor.clear]
            each(#"^(#{1,3} )(.*)$"#) { found in
                text.addAttribute(.font, value: font("NIInter-SemiBold", 18), range: found.range(at: 2))
                if found.range(at: 2).length > 0 { text.addAttributes(hidden, range: found.range(at: 1)) }
            }
            each(#"(\*\*)([^*\n]+)(\*\*)"#) { found in
                text.addAttribute(.font, value: font("NIInter-SemiBold", 17), range: found.range(at: 2))
                for i in [1, 3] { text.addAttributes(hidden, range: found.range(at: i)) }
            }
            each(#"(?<!\*)(\*)([^*\n]+)(\*)(?!\*)"#) { found in
                text.addAttribute(.obliqueness, value: 0.18, range: found.range(at: 2))
                for i in [1, 3] { text.addAttributes(hidden, range: found.range(at: i)) }
            }
            each(#"^ *(•|\d+\.) .*$"#) { found in
                let hang = NSMutableParagraphStyle()
                hang.lineSpacing = 4
                hang.headIndent = 18
                text.addAttribute(.paragraphStyle, value: hang, range: found.range)
            }
        }
    }
}

/// How the notes look, on top of the keyboard.
struct NotesBar: View {
    let typing: NotesTyping
    let done: () -> Void

    var body: some View {
        HStack(spacing: 0) {
            button("heading", "A heading", .heading)
            button("bold", "Bold", .bold)
            button("italic", "Italic", .italic)
            button("list", "A list", .list)
            button("list-ordered", "A numbered list", .numbers)
            Button("Done", action: done).buttonStyle(.niSmall(.primary)).fixedSize().padding(.leading, 8)
        }
        .padding(.leading, 6).padding(.trailing, 10)
        .frame(height: 56)
        .niRaised(Capsule())
        .padding(.horizontal, 16).padding(.vertical, 8)
    }

    private func button(_ icon: String, _ label: String, _ mark: CapturesRules.Mark) -> some View {
        Button { typing.mark(mark) } label: { NIIcon(icon, size: 20).frame(maxWidth: .infinity, minHeight: 46).contentShape(Rectangle()) }
            .buttonStyle(.niPress).foregroundStyle(NI.foreground).accessibilityLabel(label)
    }
}
