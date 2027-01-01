//
//  NIWidget.swift
//  dial8Widgets
//
//  The Home Screen widget, in three sizes, and the Lock Screen's. What they say is decided in
//  Shared/Widget/WidgetDay.swift; here it is read and drawn.
//

import AppIntents
import SwiftUI
import WidgetKit

// MARK: - Edit Widget

struct NIWidgetChoices: WidgetConfigurationIntent {
    static let title: LocalizedStringResource = "Your day"
    static let description = IntentDescription("What needs you, and what’s next.")

    @Parameter(title: "Show names", default: true)
    var names: Bool
}

// MARK: - Checking a to-do off

/// The one thing that works without opening the app. It runs in the widget's own process, with the widget's own key.
struct CheckTodoIntent: AppIntent {
    static let title: LocalizedStringResource = "Check off a to-do"
    static let isDiscoverable = false
    /// On a locked iPhone it asks to unlock first.
    static let authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

    @Parameter(title: "To-do") var todo: String
    /// What the press makes it.
    @Parameter(title: "Done") var done: Bool

    init() {}
    init(todo: String, done: Bool) {
        self.todo = todo
        self.done = done
    }

    func perform() async throws -> some IntentResult {
        do {
            try await WidgetServer.finish(todo, done: done)
            WidgetStore.ticks[todo] = done ? WidgetTick(state: .done, at: .now) : nil
        } catch {
            WidgetStore.ticks[todo] = WidgetTick(state: .failed, at: .now)
        }
        return .result()
    }
}

// MARK: - Reading

struct NIEntry: TimelineEntry {
    enum Content {
        case signedOut
        /// Signed in, and nothing has been read yet.
        case unread
        case day(WidgetDay, [WidgetDay.Row])
    }

    let date: Date
    var names = true
    var content: Content
    var recording: WidgetRecording?
    /// Without a key of its own, a press on a box opens the to-do.
    var checks = false
}

enum NIReading {
    static func entry(at date: Date, names: Bool) -> NIEntry {
        let recording = WidgetStore.recording.flatMap { $0.runs(at: date) ? $0 : nil }
        guard WidgetStore.signedIn != false else { return NIEntry(date: date, names: names, content: .signedOut) }
        // A new copy of the app knows nobody yet, whatever an earlier one left.
        guard WidgetStore.signedIn == true, let day = WidgetStore.day else { return NIEntry(date: date, names: names, content: .unread, recording: recording) }
        return NIEntry(date: date, names: names, content: .day(day, day.rows(WidgetStore.ticks, at: date)), recording: recording, checks: WidgetStore.access != nil)
    }

    /// Reads the day again where that helps, then every look it has until the next read.
    static func timeline(names: Bool) async -> Timeline<NIEntry> {
        let pressed = WidgetStore.ticks.values.map(\.at).max() ?? .distantPast
        // Right after a press or the app's own read there is nothing new to ask for.
        if Date.now.timeIntervalSince(max(WidgetStore.day?.readAt ?? .distantPast, pressed)) > 60 {
            await WidgetServer.refresh()
            await WidgetServer.tellPushToken()
        }
        // What the last read already knows.
        if let read = WidgetStore.day.map({ $0.todosAt ?? $0.readAt }), WidgetStore.ticks.values.contains(where: { $0.at < read }) { WidgetStore.ticks = WidgetStore.ticks.filter { $0.value.at >= read } }

        let now = Date.now
        var moments = [now]
        for tick in WidgetStore.ticks.values { moments.append(tick.at.addingTimeInterval(tick.state == .done ? WidgetTick.stays : WidgetTick.warns)) }
        moments += WidgetStore.day?.moments(after: now) ?? []
        if let recording = WidgetStore.recording { moments.append(recording.ends) }
        // About what iPhone allows in a day. Without a key only the app brings something new.
        let next = now.addingTimeInterval(WidgetStore.recording?.runs(at: now) == true ? 10 * 60 : WidgetStore.access == nil ? 4 * 3600 : 30 * 60)
        return Timeline(entries: Set(moments.filter { $0 >= now }).sorted().map { entry(at: $0, names: names) }, policy: .after(next))
    }

    /// For the gallery, before there is a day of the person's own.
    static let sample: NIEntry = {
        let now = Date.now, start = Calendar.current.startOfDay(for: now)
        func at(_ hour: Int, _ minute: Int = 0) -> Date { Calendar.current.date(bySettingHour: hour, minute: minute, second: 0, of: start) ?? start }
        let day = WidgetDay(workspace: "", agentName: nil, readAt: now, count: 2, needs: [
            .init(id: "1", kind: "draft_email", title: "Answer a new customer"), .init(id: "2", kind: "question", title: "Pick a time for Friday")], events: [
            .init(id: "1", title: "Team meeting", start: max(at(10), now.addingTimeInterval(600)), end: max(at(11), now.addingTimeInterval(4200)), allDay: false, color: nil)],
            todos: [.init(id: "1", title: "Order supplies", due: nil), .init(id: "2", title: "Send the invoice", due: nil)], todoCount: 2)
        return NIEntry(date: now, content: .day(day, day.rows([:], at: now)))
    }()
}

struct NIProvider: AppIntentTimelineProvider {
    func placeholder(in context: Context) -> NIEntry { NIReading.sample }

    func snapshot(for choices: NIWidgetChoices, in context: Context) async -> NIEntry {
        let entry = NIReading.entry(at: .now, names: choices.names)
        if context.isPreview { if case .day = entry.content {} else { return NIReading.sample } }
        return entry
    }

    func timeline(for choices: NIWidgetChoices, in context: Context) async -> Timeline<NIEntry> { await NIReading.timeline(names: choices.names) }
}

/// The Lock Screen shows no names: anyone can see it.
struct NILockProvider: TimelineProvider {
    func placeholder(in context: Context) -> NIEntry { NIReading.sample }
    func getSnapshot(in context: Context, completion: @escaping @Sendable (NIEntry) -> Void) {
        let entry = NIReading.entry(at: .now, names: false)
        if context.isPreview { if case .day = entry.content {} else { return completion(NIReading.sample) } }
        completion(entry)
    }
    func getTimeline(in context: Context, completion: @escaping @Sendable (Timeline<NIEntry>) -> Void) {
        Task { completion(await NIReading.timeline(names: false)) }
    }
}

/// The server can ask the widgets to read again. Apple's address for that goes to it with the widget's key.
struct NIPushHandler: WidgetPushHandler {
    func pushTokenDidChange(_ pushInfo: WidgetPushInfo, widgets: [WidgetInfo]) {
        WidgetStore.pushToken = widgets.isEmpty ? nil : pushInfo.token.map { String(format: "%02x", $0) }.joined()
        // If iOS stops this first, the next read tells it.
        Task { await WidgetServer.tellPushToken() }
    }
}

// MARK: - The widgets

struct NIWidget: Widget {
    var body: some WidgetConfiguration {
        AppIntentConfiguration(kind: WidgetStore.kind, intent: NIWidgetChoices.self, provider: NIProvider()) { NIHomeView(entry: $0) }
            .configurationDisplayName("Your day")
            .description("What needs you and what’s next, with buttons to talk and to record.")
            .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
            .contentMarginsDisabled()
            .pushHandler(NIPushHandler.self)
    }
}

struct NILockWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: WidgetStore.lockKind, provider: NILockProvider()) { NILockView(entry: $0) }
            .configurationDisplayName("What needs you")
            .description("How many things need you, and when the next one on your calendar is.")
            .supportedFamilies([.accessoryCircular, .accessoryRectangular, .accessoryInline])
            .pushHandler(NIPushHandler.self)
    }
}
