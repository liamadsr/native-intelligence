import SwiftUI

// MARK: - Buttons

/// The design's text buttons. One black one on a screen, for its main step.
struct NIButtonStyle: ButtonStyle {
    enum Kind { case primary, second, plain, danger }
    var kind: Kind = .primary
    var height: CGFloat = 48
    var wide = false
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.ni(height < 40 ? 14 : 16, .medium))
            .lineLimit(1)
            .minimumScaleFactor(0.8)
            .padding(.horizontal, height < 40 ? 15 : 20)
            .frame(maxWidth: wide ? .infinity : nil, minHeight: height)
            .foregroundStyle(ink)
            .background(fill, in: Capsule())
            .contentShape(Capsule())
            .opacity(isEnabled ? (configuration.isPressed ? 0.7 : 1) : 0.4)
    }

    private var ink: Color {
        switch kind {
        case .primary: NI.onPrimary
        case .second, .plain: NI.foreground
        case .danger: .white
        }
    }

    private var fill: Color {
        switch kind {
        case .primary: NI.primary
        case .second: NI.tintHover
        case .plain: .clear
        case .danger: NI.danger
        }
    }
}

extension ButtonStyle where Self == NIButtonStyle {
    static var niPrimary: NIButtonStyle { NIButtonStyle(kind: .primary, wide: true) }
    static var niSecond: NIButtonStyle { NIButtonStyle(kind: .second, wide: true) }
    static var niPlain: NIButtonStyle { NIButtonStyle(kind: .plain, wide: true) }
    /// The buttons inside a card, two points lower.
    static func niCard(_ kind: NIButtonStyle.Kind = .primary) -> NIButtonStyle { NIButtonStyle(kind: kind, height: 46, wide: true) }
    static func niSmall(_ kind: NIButtonStyle.Kind = .second) -> NIButtonStyle { NIButtonStyle(kind: kind, height: 36) }
}

/// Dims what it wraps while a finger is on it, and draws nothing of its own: rows, cards, icons.
struct NIPressStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.contentShape(Rectangle()).opacity(configuration.isPressed ? 0.55 : 1)
    }
}

extension ButtonStyle where Self == NIPressStyle {
    static var niPress: NIPressStyle { NIPressStyle() }
}

/// A round button with an icon: floating in the top bar, or flat inside something.
struct NIRoundButton: View {
    let icon: String
    let label: String
    var size: CGFloat = 44
    var floating = true
    var fill: Color?
    var ink: Color = NI.foreground
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Group {
                if floating || fill != nil {
                    NIIcon(icon, size: size >= 54 ? 24 : 21)
                        .frame(width: size, height: size)
                        .niRaised(Circle(), fill: fill ?? NI.raise)
                } else {
                    NIIcon(icon).frame(width: size, height: size)
                }
            }
            .foregroundStyle(ink)
        }
        .buttonStyle(.niPress)
        .accessibilityLabel(label)
    }
}

/// The four moving bars that mean "say it".
struct NIWave: View {
    var height: CGFloat = 16
    var bars = 4
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    private let rest: [CGFloat] = [0.4, 0.9, 0.6, 0.35]

    var body: some View {
        TimelineView(.animation(minimumInterval: 1 / 20, paused: reduceMotion)) { time in
            let t = time.date.timeIntervalSinceReferenceDate
            HStack(spacing: 2.5) {
                ForEach(0..<bars, id: \.self) { i in
                    let moved = 0.65 + 0.35 * sin(t * 2.1 + Double(i) * 1.9)
                    Capsule().frame(width: 2.5, height: height * (reduceMotion ? rest[i % 4] : moved))
                }
            }
            .frame(height: height)
        }
        .accessibilityHidden(true)
    }
}

// MARK: - Lists

/// A heading over a list, with how many there are and, at its end, one small button.
struct NIListHead: View {
    let title: String
    var count: Int?
    var actionLabel: String?
    var action: (() -> Void)?

    init(_ title: String, count: Int? = nil, actionLabel: String? = nil, action: (() -> Void)? = nil) {
        self.title = title
        self.count = count
        self.actionLabel = actionLabel
        self.action = action
    }

    var body: some View {
        HStack(spacing: 8) {
            Text(title).ni(.head).accessibilityAddTraits(.isHeader)
            if let count { Text("\(count)").font(.ni(14)).foregroundStyle(NI.quiet) }
            Spacer(minLength: 0)
            if let actionLabel, let action {
                Button(actionLabel, action: action)
                    .font(.ni(14)).foregroundStyle(NI.quiet)
                    .frame(minHeight: 32).contentShape(Rectangle())
            }
        }
        .foregroundStyle(NI.foreground)
        .padding(.top, 22)
        .padding(.bottom, 4)
    }
}

/// One row of a list: something at its start, two lines of words, something at its end.
struct NIRow<Lead: View, Trail: View>: View {
    let title: String
    var detail: Text?
    /// New: the title is heavier, with a blue dot after it.
    var isNew = false
    var minHeight: CGFloat = 64
    var line = true
    var detailLines = 2
    @ViewBuilder var lead: Lead
    @ViewBuilder var trail: Trail

    var body: some View {
        HStack(spacing: 14) {
            if Lead.self != EmptyView.self { lead.frame(minWidth: 24) }
            VStack(alignment: .leading, spacing: 1) {
                HStack(spacing: 8) {
                    Text(title).ni(isNew ? .bodyStrong : .bodyMedium).multilineTextAlignment(.leading)
                    if isNew { Circle().fill(NI.unread).frame(width: 8, height: 8).accessibilityLabel("New") }
                }
                if let detail {
                    detail.ni(.small).foregroundStyle(NI.quiet).lineLimit(detailLines).multilineTextAlignment(.leading)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            trail.font(.ni(13)).foregroundStyle(NI.quiet).multilineTextAlignment(.trailing)
        }
        .foregroundStyle(NI.foreground)
        .padding(.vertical, 10)
        .frame(minHeight: minHeight)
        .overlay(alignment: .bottom) { if line { NI.line.frame(height: 1) } }
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}

extension NIRow where Lead == EmptyView {
    /// Named, always: a closure without a name is the lead.
    @_disfavoredOverload
    init(title: String, detail: Text? = nil, isNew: Bool = false, minHeight: CGFloat = 64, line: Bool = true, @ViewBuilder trail: () -> Trail) {
        self.init(title: title, detail: detail, isNew: isNew, minHeight: minHeight, line: line, lead: { EmptyView() }, trail: trail)
    }
}

extension NIRow where Trail == EmptyView {
    init(title: String, detail: Text? = nil, isNew: Bool = false, minHeight: CGFloat = 64, line: Bool = true, @ViewBuilder lead: () -> Lead) {
        self.init(title: title, detail: detail, isNew: isNew, minHeight: minHeight, line: line, lead: lead, trail: { EmptyView() })
    }
}

/// The little arrow at the end of a row that opens something.
extension NIRow where Lead == EmptyView, Trail == EmptyView {
    init(title: String, detail: Text? = nil, isNew: Bool = false, minHeight: CGFloat = 64, line: Bool = true) {
        self.init(title: title, detail: detail, isNew: isNew, minHeight: minHeight, line: line, lead: { EmptyView() }, trail: { EmptyView() })
    }
}

struct NIChevron: View {
    var body: some View { NIIcon("chevron-right", size: 18).foregroundStyle(NI.quiet) }
}

/// A person or a company, by their letters.
struct NIAvatar: View {
    let name: String
    var size: CGFloat = 40

    static func letters(_ name: String) -> String {
        let words = name.split(whereSeparator: { $0 == " " || $0 == "@" || $0 == "." }).filter { $0.first?.isLetter == true || $0.first?.isNumber == true }
        guard let first = words.first?.first else { return "?" }
        guard words.count > 1, let last = words.last?.first else { return String(first).uppercased() }
        return "\(first)\(last)".uppercased()
    }

    var body: some View {
        Text(Self.letters(name))
            .font(.custom("NIInter-SemiBold", fixedSize: size * 0.36))
            .foregroundStyle(NI.foreground)
            .frame(width: size, height: size)
            .background(NI.tintActive, in: Circle())
            .accessibilityHidden(true)
    }
}

/// A name and its value, one line of a page.
struct NIPair: View {
    let name: String
    let value: String

    init(_ name: String, _ value: String) {
        self.name = name
        self.value = value
    }

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 16) {
            Text(name).foregroundStyle(NI.quiet)
            Spacer(minLength: 0)
            Text(value).foregroundStyle(NI.foreground).multilineTextAlignment(.trailing)
        }
        .ni(.body)
        .padding(.vertical, 12)
        .overlay(alignment: .bottom) { NI.line.frame(height: 1) }
        .accessibilityElement(children: .combine)
    }
}

/// Two to four choices in one pill.
struct NISegments<Value: Hashable>: View {
    let options: [(value: Value, label: String)]
    @Binding var selection: Value

    var body: some View {
        HStack(spacing: 0) {
            ForEach(options, id: \.value) { option in
                let on = option.value == selection
                Button { selection = option.value } label: {
                    Text(option.label)
                        .font(.ni(14, .medium)).lineLimit(1).minimumScaleFactor(0.75)
                        .foregroundStyle(on ? NI.foreground : NI.quiet)
                        .padding(.horizontal, 6)
                        .frame(maxWidth: .infinity, minHeight: 36)
                        .background { if on { Capsule().fill(NI.segment).shadow(color: .black.opacity(0.12), radius: 1.5, y: 1) } }
                        .contentShape(Capsule())
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(on ? .isSelected : [])
            }
        }
        .padding(3)
        .background(NI.tintHover, in: Capsule())
    }
}

/// The checkbox of every to-do.
struct NICheckbox: View {
    let checked: Bool
    var size: CGFloat = 22

    var body: some View {
        RoundedRectangle(cornerRadius: size * 0.32, style: .continuous)
            .fill(checked ? NI.primary : .clear)
            .overlay {
                if checked {
                    NIIcon("check", size: size * 0.68).foregroundStyle(NI.onPrimary)
                } else {
                    RoundedRectangle(cornerRadius: size * 0.32, style: .continuous).strokeBorder(NI.controlBorder, lineWidth: 1.98)
                }
            }
            .frame(width: size, height: size)
    }
}

/// On and off.
struct NISwitchStyle: ToggleStyle {
    func makeBody(configuration: Configuration) -> some View {
        Button { configuration.isOn.toggle() } label: {
            HStack(spacing: 14) {
                configuration.label.frame(maxWidth: .infinity, alignment: .leading)
                Capsule()
                    .fill(configuration.isOn ? NI.primary : NI.controlBorder)
                    .frame(width: 48, height: 29)
                    .overlay(alignment: configuration.isOn ? .trailing : .leading) {
                        Circle().fill(NI.background).frame(width: 23, height: 23).padding(3)
                    }
                    .animation(.easeInOut(duration: 0.2), value: configuration.isOn)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isToggle)
        .accessibilityValue(configuration.isOn ? "On" : "Off")
    }
}

/// A labelled line to type in.
struct NIField: View {
    let label: String
    @Binding var text: String
    var prompt = ""
    var secure = false

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(label).ni(.smallMedium)
            Group {
                if secure { SecureField("", text: $text, prompt: Text(prompt).foregroundStyle(NI.quiet)) } else { TextField("", text: $text, prompt: Text(prompt).foregroundStyle(NI.quiet)) }
            }
            .font(.ni(17))
            .padding(.horizontal, 16)
            .frame(minHeight: 52)
            .background(NI.background, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
            .overlay { RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(NI.controlBorder, lineWidth: 1) }
            .accessibilityLabel(label)
        }
        .foregroundStyle(NI.foreground)
    }
}

// MARK: - Cards and words

extension View {
    /// A card: rounded, raised, sixteen points of room.
    func niCard(padding: CGFloat = 16) -> some View {
        self.padding(padding)
            .frame(maxWidth: .infinity, alignment: .leading)
            .niRaised(RoundedRectangle(cornerRadius: 26, style: .continuous))
    }
}

/// The small line over a card: what it is about.
struct NICardHead: View {
    var section: NISection?
    var icon: String?
    let text: String

    var body: some View {
        HStack(spacing: 8) {
            if let section { NISectionIcon(section, size: 16) }
            if let icon { NIIcon(icon, size: 16) }
            Text(text).ni(.caption)
        }
        .foregroundStyle(NI.quiet)
        .padding(.bottom, 10)
    }
}

/// One line of a settled thing, kept in the chat: what it was, and where it went.
struct NIFold: View {
    var icon: String = "check"
    let title: String
    var detail: String?
    var opens = false

    var body: some View {
        HStack(spacing: 12) {
            NIIcon(icon, size: 20)
            VStack(alignment: .leading, spacing: 0) {
                Text(title).ni(.head)
                if let detail { Text(detail).ni(.small).foregroundStyle(NI.quiet) }
            }
            .multilineTextAlignment(.leading)
            .frame(maxWidth: .infinity, alignment: .leading)
            if opens { NIChevron() }
        }
        .foregroundStyle(NI.foreground)
        .padding(.vertical, 12)
        .padding(.horizontal, 14)
        .background(NI.muted, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
        .accessibilityElement(children: .combine)
    }
}

/// The shape of words in a conversation: round, with one small corner on the side of who said them.
struct NIBubbleShape: Shape {
    let mine: Bool
    func path(in rect: CGRect) -> Path {
        UnevenRoundedRectangle(topLeadingRadius: 22, bottomLeadingRadius: mine ? 22 : 8,
                               bottomTrailingRadius: mine ? 8 : 22, topTrailingRadius: 22, style: .continuous).path(in: rect)
    }
}

/// Something to try, over the box: a press sends it.
struct NIHint: View {
    let text: String
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Text(text).font(.ni(15)).foregroundStyle(NI.foreground)
                .padding(.horizontal, 15).padding(.vertical, 8)
                .frame(minHeight: 40)
                .overlay { RoundedRectangle(cornerRadius: 20, style: .continuous).strokeBorder(NI.fieldLine, lineWidth: 1) }
                .contentShape(Rectangle())
        }
        .buttonStyle(.niPress)
    }
}

/// A page with nothing to show, or one the server can't fill yet: says which, plainly.
struct NIEmpty: View {
    let title: String
    var detail: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title).ni(.title)
            if let detail { Text(detail).ni(.sub).foregroundStyle(NI.quiet) }
        }
        .foregroundStyle(NI.foreground)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.top, 10)
        .accessibilityElement(children: .combine)
    }
}

/// A list that couldn't load: what happened, and a way to try again.
struct NILoadFailed: View {
    let message: String
    let retry: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(message).ni(.body)
            Button("Try again", action: retry).buttonStyle(.niSmall())
        }
        .foregroundStyle(NI.foreground)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.top, 10)
    }
}

/// Search and the person's picture in one raised capsule, each half its own press.
struct NISearchAndMe: View {
    let name: String

    var body: some View {
        HStack(spacing: 0) {
            Button { AppRouter.shared.open(.search) } label: { NIIcon("search", size: 21).frame(width: 46, height: 44).contentShape(Rectangle()) }
                .buttonStyle(.niPress)
                .accessibilityLabel("Search")
            Button { AppRouter.shared.open(.settings(.main)) } label: {
                Text(NIAvatar.letters(name)).font(.custom("NIInter-SemiBold", fixedSize: 13))
                    .frame(width: 34, height: 34).background(NI.tintActive, in: Circle())
                    .frame(width: 42, height: 44).contentShape(Rectangle())
            }
            .buttonStyle(.niPress)
            .accessibilityLabel("You and your settings")
        }
        .foregroundStyle(NI.foreground)
        .padding(.trailing, 2)
        .niRaised(Capsule())
    }
}
