import SwiftUI

/// Today's date, which opens the day. In the top bar it takes the title's place.
struct DayButton: View {
    let inBar: Bool
    @State private var open = false
    @State private var today = Date.now

    var body: some View {
        // The longest way to say it that fits.
        Button { open = true } label: {
            ViewThatFits(in: .horizontal) {
                label(.dateTime.weekday(.wide).month(.wide).day())
                label(.dateTime.weekday(.abbreviated).month(.wide).day())
                label(.dateTime.weekday(.abbreviated).month(.abbreviated).day())
                label(.dateTime.month(.abbreviated).day())
            }
            .frame(minHeight: inBar ? 44 : 36)
            .padding(.horizontal, inBar ? 0 : 14)
            .background { if !inBar { Capsule().fill(NI.background) } }
            .contentShape(Rectangle().inset(by: inBar ? 0 : -4))
        }
        .buttonStyle(.niPress)
        // Clear of the search and the picture beside it, and still in the middle.
        .padding(.horizontal, inBar ? 36 : 0)
        .frame(maxWidth: .infinity)
        .accessibilityHint("Shows your day")
        .onReceive(NotificationCenter.default.publisher(for: .NSCalendarDayChanged).receive(on: DispatchQueue.main)) { _ in today = .now }
        .sheet(isPresented: $open) { YourDaySheet() }
        #if DEBUG
        .task { if PreviewServer.value("-previewPage")?.hasPrefix("PhDaySheet") == true { open = true } }
        #endif
    }

    private func label(_ style: Date.FormatStyle) -> some View {
        HStack(spacing: 5) {
            Text(today.formatted(style)).font(inBar ? .ni(15, .semibold) : .ni(14)).lineLimit(1).fixedSize()
            NIIcon("chevron-down", size: 15)
        }
        .foregroundStyle(inBar ? NI.foreground : NI.quiet)
    }
}

/// A day of the person's calendar, over the conversation.
struct YourDaySheet: View {
    @ObservedObject private var store = CalendarStore.shared
    @Environment(\.dismiss) private var dismiss
    @State private var day = Calendar.current.startOfDay(for: .now)

    var body: some View {
        NISheet {
            HStack(spacing: 8) {
                Text(day.formatted(.dateTime.weekday(.wide).month(.wide).day())).font(.ni(19, .semibold)).accessibilityAddTraits(.isHeader)
                Spacer(minLength: 0)
                Button("Open calendar") { go(.day(day)) }
                    .font(.ni(15)).foregroundStyle(NI.quiet).frame(minHeight: 44).buttonStyle(.niPress)
            }
            CalendarWeek(day: $day).padding(.horizontal, -6).padding(.top, 2).padding(.bottom, 10)
            if store.has(day) {
                let events = store.events(on: day)
                ForEach(events) { event in
                    Button { go(.event(id: event.id, on: day)) } label: { DayEvent(event: event, day: day) }.buttonStyle(.niPress)
                }
                if events.isEmpty { Text("Nothing booked.").ni(.body).foregroundStyle(NI.quiet).padding(.top, 10).padding(.bottom, 18) }
            } else if let problem = store.problem { NILoadFailed(message: problem) { Task { await store.load(day) } } }
            else { ProgressView().tint(NI.quiet).frame(maxWidth: .infinity).padding(.vertical, 24) }
        }
        .task(id: day) { await store.load(day) }
    }

    private func go(_ route: CalendarRoute) {
        dismiss()
        AppRouter.shared.open(.calendar(route))
    }
}

/// When it starts, a bar in its calendar's color, what it is, and until when and where.
private struct DayEvent: View {
    let event: CalendarEvent
    let day: Date
    @ScaledMetric(relativeTo: .subheadline) private var times: CGFloat = 58

    private var starts: String {
        guard !event.allDay, let span = event.span else { return "All day" }
        return span.start < day ? "Goes on" : CalendarRules.clock(span.start)
    }

    private var detail: String {
        let until = event.allDay ? nil : event.span.flatMap { span in
            span.end <= span.start ? nil : "Until \(CalendarRules.clock(span.end))" + (Calendar.current.isDate(span.end, inSameDayAs: day) || span.end.timeIntervalSince(day) == 86_400 ? "" : " on \(span.end.formatted(.dateTime.weekday(.wide)))")
        }
        return [until, event.place].compactMap(\.self).joined(separator: ", ")
    }

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            Text(starts).font(.ni(14)).monospacedDigit().foregroundStyle(NI.quiet).padding(.top, 2).frame(width: times, alignment: .leading)
            VStack(alignment: .leading, spacing: 0) {
                Text(event.name).ni(.head)
                if !detail.isEmpty { Text(detail).ni(.small).foregroundStyle(NI.quiet) }
            }
            .multilineTextAlignment(.leading)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.leading, 15)
            .overlay(alignment: .leading) { Capsule().fill(event.ink).frame(width: 3) }
        }
        .foregroundStyle(NI.foreground)
        .padding(.vertical, 9)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}
