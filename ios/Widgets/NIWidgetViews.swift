//
//  NIWidgetViews.swift
//  dial8Widgets
//
//  As drawn on the page PhWidgets of the design file, where the sizes are those of a 430 point wide iPhone.
//  A smaller phone gets the same drawing, smaller.
//

import AppIntents
import SwiftUI
import WidgetKit

extension EnvironmentValues {
    /// How much smaller than drawn.
    @Entry fileprivate var scale: CGFloat = 1
}

struct NIHomeView: View {
    let entry: NIEntry
    @Environment(\.widgetFamily) private var family
    @Environment(\.redactionReasons) private var hidden

    /// Off by the person's choice, or because the iPhone is locked and they told it to hide widgets then.
    private var names: Bool { entry.names && !hidden.contains(.privacy) }

    var body: some View {
        // While iPhone waits for the widget it shows gray bars, never the sample's words.
        if hidden.contains(.placeholder) { drawing } else { drawing.unredacted() }
    }

    private var drawing: some View {
        GeometryReader { space in
            let scale = min(space.size.width / (family == .systemSmall ? 170 : 364), 1.06)
            content
                .padding(16 * scale)
                .frame(width: space.size.width, height: space.size.height, alignment: .topLeading)
                .environment(\.scale, scale)
        }
        .foregroundStyle(Ink.words)
        .dynamicTypeSize(...DynamicTypeSize.large)
        .containerBackground(for: .widget) { NI.raise }
        .widgetURL(entry.recording == nil ? WidgetLink.agent.url(in: space) : URL(string: "dial8://recording"))
    }

    private var space: String? { if case .day(let day, _) = entry.content { day.workspace } else { nil } }

    @ViewBuilder private var content: some View {
        switch entry.content {
        case .signedOut: NINote(words: "Sign in to see your day")
        case .unread where entry.recording == nil: NINote(words: "Open the app to see your day")
        case .unread: family == .systemSmall ? AnyView(NISmall(entry: entry, day: nil, names: names)) : AnyView(NIHead(entry: entry, day: nil, names: names, dated: false))
        case .day(let day, let rows):
            switch family {
            case .systemSmall: NISmall(entry: entry, day: day, names: names)
            case .systemMedium: NIMedium(entry: entry, day: day, names: names)
            default: NILarge(entry: entry, day: day, todos: rows, names: names)
            }
        }
    }
}

private enum Ink {
    static let words = NI.dyn(0x171717, 0xEDEDED)
    static let quiet = NI.dyn(0x6B6B70, 0xA2A2A8)
    static let line = NI.dyn(0x000000, 0xFFFFFF, 0.09, 0.11)
    static let second = NI.dyn(0x000000, 0xFFFFFF, 0.055, 0.10)
    static let link = NI.dyn(0x1D4ED8, 0x8FB4FF)
    static let red = NI.dyn(0xFF3B30, 0xFF453A)
    static let box = NI.dyn(0xB4B4BA, 0x6A6A70)
    static let done = NI.dyn(0x16A34A, 0x16A34A)
}

// MARK: - Type and sizes

private struct Sized: ViewModifier {
    let size: CGFloat, weight: Font.Weight, tracking: CGFloat
    @Environment(\.scale) private var scale
    func body(content: Content) -> some View {
        content.font(.ni(size * scale, weight)).tracking(size * scale * tracking)
    }
}

private extension View {
    func sized(_ size: CGFloat, _ weight: Font.Weight = .regular, tracking: CGFloat = -0.008) -> some View { modifier(Sized(size: size, weight: weight, tracking: tracking)) }
}

// MARK: - The agent

/// A still picture of the agent. Where the app hasn't made one yet, a flat face.
private struct NIAgent: View {
    let face: WidgetStore.Face
    let size: CGFloat
    @Environment(\.colorScheme) private var scheme
    @Environment(\.scale) private var scale

    var body: some View {
        let side = size * scale
        Color.clear.frame(width: side, height: side)
            .overlay {
                if let file = WidgetStore.picture(face, dark: scheme == .dark), let picture = UIImage(contentsOfFile: file.path) {
                    Image(uiImage: picture).resizable().widgetAccentedRenderingMode(.desaturated).frame(width: side * 1.6, height: side * 1.6)
                } else { NIFlatFace().foregroundStyle(Ink.box).padding(side * 0.1) }
            }
            // One picture fades into the next: iPhone allows that much movement.
            .id(face).transition(.opacity)
            .accessibilityHidden(true)
    }
}

/// The agent in one color, its eyes left open.
struct NIFlatFace: View {
    var body: some View {
        GeometryReader { space in
            let side = min(space.size.width, space.size.height)
            Path { path in
                path.addEllipse(in: CGRect(x: 0, y: 0, width: side, height: side))
                for x in [0.29, 0.595] { path.addRoundedRect(in: CGRect(x: side * x, y: side * 0.32, width: side * 0.115, height: side * 0.24), cornerSize: CGSize(width: side * 0.0575, height: side * 0.0575)) }
            }
            .fill(style: FillStyle(eoFill: true))
        }
        .aspectRatio(1, contentMode: .fit)
        .accessibilityHidden(true)
    }
}

// MARK: - Talk and Record

private struct NITalkButton: View {
    let agent: String?
    /// On the small one each takes half the width.
    var wide = false
    @Environment(\.scale) private var scale

    var body: some View {
        Button(intent: TalkIntent()) {
            // The sign is cut out, so it still shows where iPhone takes the colors away.
            Capsule().fill(Ink.words)
                .overlay {
                    HStack(spacing: 2.5 * scale) {
                        ForEach([8, 17, 12, 7], id: \.self) { Capsule().frame(width: 2.5 * scale, height: CGFloat($0) * scale) }
                    }
                    .blendMode(.destinationOut)
                }
                .compositingGroup()
                .frame(width: wide ? nil : 44 * scale, height: wide ? 44 : 44 * scale)
                .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Talk to \(agent ?? "your agent")")
    }
}

private struct NIRecordButton: View {
    var running = false
    var wide = false
    @Environment(\.scale) private var scale

    var body: some View {
        Button(intent: StartCaptureIntent()) {
            Capsule().fill(Ink.second)
                .overlay {
                    Circle().strokeBorder(Ink.red, lineWidth: 1.6 * scale).frame(width: 27 * scale, height: 27 * scale)
                    Circle().fill(Ink.red).frame(width: 18.5 * scale, height: 18.5 * scale)
                }
                .frame(width: wide ? nil : 44 * scale, height: wide ? 44 : 44 * scale)
                .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(running ? "Open the recording" : "Record")
    }
}

// MARK: - Words

/// The time of a recording. The phone counts it.
private struct NITime: View {
    let recording: WidgetRecording
    var body: some View {
        Group {
            if let paused = recording.paused { Text(WidgetRecording.clock(paused)) }
            else { Text(timerInterval: recording.since...recording.since.addingTimeInterval(24 * 3600), countsDown: false) }
        }
        .monospacedDigit().lineLimit(1)
    }
}

/// The name gives way; the time never does.
private struct NILine: View {
    let line: WidgetLine
    var body: some View {
        HStack(spacing: 0) {
            if let name = line.name { Text(name).lineLimit(1) }
            Text(line.rest).lineLimit(1).layoutPriority(1)
        }
        .sized(13)
        .foregroundStyle(Ink.quiet)
        .accessibilityElement(children: .ignore).accessibilityLabel(line.whole)
    }
}

private struct NINote: View {
    let words: String
    @Environment(\.scale) private var scale
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            NIAgent(face: .resting, size: 52)
            Spacer(minLength: 8 * scale)
            Text(words).sized(17, .semibold, tracking: -0.014).fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
    }
}

private extension NIEntry {
    func face(_ day: WidgetDay?) -> WidgetStore.Face { recording != nil ? .listening : (day?.count ?? 0) > 0 ? .needs : .resting }
}

// MARK: - Small

private struct NISmall: View {
    let entry: NIEntry
    let day: WidgetDay?
    let names: Bool
    @Environment(\.scale) private var scale

    /// The buttons stay 44 tall on a smaller iPhone: the agent's picture gives the room.
    private var agent: CGFloat { 48 - (44 / scale - 44) }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            NIAgent(face: entry.face(day), size: agent).padding(.leading, -3 * scale).padding(.top, -5 * scale)
            Spacer(minLength: 0)
            if let recording = entry.recording {
                NITime(recording: recording).sized(20, .semibold, tracking: -0.016)
                Text(recording.paused == nil ? "Recording" : "Paused").sized(13).foregroundStyle(Ink.quiet)
            } else if let day {
                // From ten on the longer words don't fit on one line.
                Text(day.count < 10 ? WidgetWords.count(day.count) : WidgetWords.short(day.count)).sized(16, .semibold, tracking: -0.016)
                    .lineLimit(1).minimumScaleFactor(0.85)
                NILine(line: WidgetWords.line(day, at: entry.date, names: names))
            }
            Spacer(minLength: 0)
            HStack(spacing: 8 * scale) {
                if entry.recording == nil { NITalkButton(agent: day?.agentName, wide: true) }
                NIRecordButton(running: entry.recording != nil, wide: true)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
    }
}

// MARK: - Medium and large

private struct NIHead: View {
    let entry: NIEntry
    let day: WidgetDay?
    let names: Bool
    /// The large one has the whole day under it, so the date stands here.
    let dated: Bool
    @Environment(\.scale) private var scale

    var body: some View {
        HStack(spacing: 12 * scale) {
            NIAgent(face: entry.face(day), size: 52).padding(.leading, -3 * scale)
            VStack(alignment: .leading, spacing: 1 * scale) {
                if let recording = entry.recording {
                    NITime(recording: recording).sized(20, .semibold, tracking: -0.018)
                    Text(recording.paused == nil ? "Recording" : "Paused").sized(13).foregroundStyle(Ink.quiet)
                } else if let day {
                    Text(WidgetWords.count(day.count)).sized(17, .semibold, tracking: -0.014).lineLimit(1).minimumScaleFactor(0.8)
                    NILine(line: dated && !day.isOld(at: entry.date) ? WidgetLine(rest: WidgetWords.date(entry.date)) : WidgetWords.line(day, at: entry.date, names: names))
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            HStack(spacing: 8 * scale) {
                if entry.recording == nil { NITalkButton(agent: day?.agentName) }
                NIRecordButton(running: entry.recording != nil)
            }
        }
        .frame(height: 48 * scale)
        .padding(.top, -2 * scale)
    }
}

private struct NIMedium: View {
    let entry: NIEntry
    let day: WidgetDay
    let names: Bool
    @Environment(\.scale) private var scale

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            NIHead(entry: entry, day: day, names: names, dated: false)
            Group {
                if day.count > 0 { NINeeds(day: day, names: names, height: 42) }
                else { NIEvents(day: day, at: entry.date, names: names, most: 2, height: 40) }
            }
            .padding(.top, 10 * scale)
        }
    }
}

private struct NILarge: View {
    let entry: NIEntry
    let day: WidgetDay
    let todos: [WidgetDay.Row]
    let names: Bool
    @Environment(\.scale) private var scale

    private var clear: Bool { day.count == 0 }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            NIHead(entry: entry, day: day, names: names, dated: true)
            if !clear { NINeeds(day: day, names: names, height: names ? 40 : 46).padding(.top, 14 * scale) }
            if !day.today(at: entry.date).isEmpty {
                title("Today")
                NIEvents(day: day, at: entry.date, names: names, most: clear ? 4 : 2, height: names ? 33 : 40)
            }
            if !todos.isEmpty {
                title("To do")
                if names {
                    ForEach(todos.prefix(clear ? 3 : 2), id: \.todo.id) { NITodo(row: $0, checks: entry.checks, space: day.workspace) }
                } else {
                    Text(day.todoCount == 1 ? "1 to-do" : "\(day.todoCount) to-dos").sized(14.5, .medium).frame(height: 36 * scale)
                }
            }
        }
    }

    private func title(_ words: String) -> some View {
        Text(words).sized(12.5, .semibold, tracking: 0).foregroundStyle(Ink.quiet)
            .padding(.top, (names ? 13 : 15) * scale).padding(.bottom, 1 * scale)
            .accessibilityAddTraits(.isHeader)
    }
}

// MARK: - Rows

private struct NINeeds: View {
    let day: WidgetDay
    let names: Bool
    let height: CGFloat
    @Environment(\.scale) private var scale

    var body: some View {
        VStack(spacing: 0) {
            if names {
                ForEach(Array(day.needs.prefix(2).enumerated()), id: \.element.id) { at, need in
                    if at > 0 { line }
                    Link(destination: WidgetLink.need(need.id).url(in: day.workspace)) { row(need.kind, WidgetWords.title(need), WidgetWords.status(need)) }
                }
            } else {
                ForEach(Array(WidgetWords.groups(day.needs).prefix(2).enumerated()), id: \.offset) { at, group in
                    if at > 0 { line }
                    Link(destination: WidgetLink.agent.url(in: day.workspace)) { row(group.kind, group.words, group.status) }
                }
            }
        }
    }

    private var line: some View { Rectangle().fill(Ink.line).frame(height: 1) }

    private func row(_ kind: String, _ words: String, _ status: String) -> some View {
        HStack(spacing: 11 * scale) {
            NISectionIcon(Self.section(kind), size: 18 * scale).widgetAccentable()
            Text(words).sized(14.5, .medium).lineLimit(1).frame(maxWidth: .infinity, alignment: .leading)
            Text(status).sized(12.5, .medium).foregroundStyle(Ink.link).lineLimit(1).fixedSize()
        }
        .frame(height: (height - 0.5) * scale)
        .contentShape(Rectangle())
    }

    /// As the app's own list has them (`NeedItem.section`).
    private static func section(_ kind: String) -> NISection {
        switch kind {
        case "draft_email": .mail
        case "needs_input", "needs_review", "work_proposal": .agents
        default: .tasks
        }
    }
}

private struct NIEvents: View {
    let day: WidgetDay
    let at: Date
    let names: Bool
    let most: Int
    let height: CGFloat
    @Environment(\.scale) private var scale

    var body: some View {
        VStack(spacing: 0) {
            ForEach(day.today(at: at).prefix(most), id: \.id) { event in
                Link(destination: (names ? WidgetLink.event(event.id, on: event.start) : .day).url(in: day.workspace)) { row(event) }
            }
        }
    }

    private func row(_ event: WidgetDay.Event) -> some View {
        HStack(spacing: 10 * scale) {
            Text(event.allDay ? "All day" : WidgetWords.clock(event.start)).sized(13).monospacedDigit().foregroundStyle(Ink.quiet)
                .lineLimit(1).minimumScaleFactor(0.8).frame(width: 52 * scale, alignment: .leading)
            Capsule().fill(Self.color(event.color)).frame(width: 3 * scale, height: 20 * scale).widgetAccentable()
            Text(names ? WidgetWords.safe(event.title) ?? "Event" : "Event").sized(14.5, .medium).lineLimit(1).frame(maxWidth: .infinity, alignment: .leading)
            // How long the one that is on goes on, and how long a long one takes.
            if !event.allDay, event.start <= at || event.end.timeIntervalSince(event.start) > 3600 {
                Text("Until \(WidgetWords.clock(event.end).replacingOccurrences(of: " AM", with: "").replacingOccurrences(of: " PM", with: ""))").sized(12.5).foregroundStyle(Ink.quiet).lineLimit(1).fixedSize()
            }
        }
        .frame(height: height * scale)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }

    private static func color(_ text: String?) -> Color {
        guard let text = text?.trimmingCharacters(in: CharacterSet(charactersIn: "#")), text.count == 6, let value = UInt32(text, radix: 16) else { return NISection.calendar.color }
        return NI.dyn(value, value)
    }
}

private struct NITodo: View {
    let row: WidgetDay.Row
    let checks: Bool
    let space: String
    @Environment(\.scale) private var scale

    private var title: String { WidgetWords.safe(row.todo.title) ?? "A to-do" }
    private var link: URL { WidgetLink.todo(row.todo.id).url(in: space) }

    var body: some View {
        HStack(spacing: 11 * scale) {
            Group {
                if checks {
                    // Not a Toggle: after a press the whole widget kept its old picture until the next press (iOS 27.2, Simulator).
                    Button(intent: CheckTodoIntent(todo: row.todo.id, done: !row.done)) { NIBox(on: row.done) }
                        .buttonStyle(.plain)
                        .accessibilityLabel(title)
                        .accessibilityValue(row.done ? "Done" : "Not done")
                        .accessibilityAddTraits(.isToggle)
                } else {
                    Link(destination: link) { NIBox(on: false) }.accessibilityLabel("Open \(title)")
                }
            }
            .padding(.horizontal, -8 * scale)
            Link(destination: link) {
                HStack(spacing: 10 * scale) {
                    Text(title).sized(14.5, .medium).strikethrough(row.done).foregroundStyle(row.done ? Ink.quiet : Ink.words)
                        .lineLimit(1).frame(maxWidth: .infinity, alignment: .leading)
                    if row.failed { Text("Not saved").sized(12.5).foregroundStyle(Ink.quiet).fixedSize() }
                }
                .frame(height: 36 * scale)
                .contentShape(Rectangle())
            }
        }
    }
}

private struct NIBox: View {
    let on: Bool
    @Environment(\.scale) private var scale

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 6.5 * scale, style: .continuous)
        ZStack {
            if on {
                shape.fill(Ink.done)
                Image(systemName: "checkmark").font(.system(size: 11 * scale, weight: .bold)).blendMode(.destinationOut)
            } else { shape.strokeBorder(Ink.box, lineWidth: 1.6 * scale) }
        }
        .compositingGroup()
        .frame(width: 20 * scale, height: 20 * scale)
        .frame(width: 36 * scale, height: 36 * scale)
        .contentShape(Rectangle())
    }
}

// MARK: - The Lock Screen

struct NILockView: View {
    let entry: NIEntry
    @Environment(\.widgetFamily) private var family

    private var day: WidgetDay? { if case .day(let day, _) = entry.content { day } else { nil } }
    /// "Next at 10 AM", and nothing where there is nothing to say.
    private var line: String? { day.map { WidgetWords.line($0, at: entry.date, names: false).whole } }

    var body: some View {
        Group {
            switch family {
            case .accessoryCircular:
                ZStack {
                    AccessoryWidgetBackground()
                    VStack(spacing: 2) {
                        NIFlatFace().frame(width: 23, height: 23)
                        if let day { Text("\(day.count)").font(.ni(17, .semibold)).widgetAccentable() }
                    }
                }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(day.map { WidgetWords.count($0.count) } ?? "Open Native Intelligence")
            case .accessoryInline:
                if let day { Text([WidgetWords.short(day.count), line].compactMap { $0 }.joined(separator: ", ")) } else { Text("Open Native Intelligence") }
            default:
                VStack(alignment: .leading, spacing: 1) {
                    HStack(spacing: 6) {
                        NIFlatFace().frame(width: 16, height: 16)
                        Text(day.map { WidgetWords.short($0.count) } ?? (signedOut ? "Sign in" : "Open the app")).font(.ni(15, .semibold)).lineLimit(1)
                    }
                    .widgetAccentable()
                    Text(line ?? "to see your day").font(.ni(14)).lineLimit(1)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
        .dynamicTypeSize(...DynamicTypeSize.large)
        .containerBackground(for: .widget) { Color.clear }
        .widgetURL(WidgetLink.agent.url(in: day?.workspace))
    }

    private var signedOut: Bool { if case .signedOut = entry.content { true } else { false } }
}

// MARK: - Previews

#Preview("Small", as: .systemSmall) { NIWidget() } timeline: { NIReading.sample }
#Preview("Medium", as: .systemMedium) { NIWidget() } timeline: { NIReading.sample }
#Preview("Large", as: .systemLarge) { NIWidget() } timeline: { NIReading.sample }
#Preview("Lock Screen", as: .accessoryRectangular) { NILockWidget() } timeline: { NIReading.sample }
