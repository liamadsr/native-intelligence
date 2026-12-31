import SwiftUI

/// A day: the week over it, and its hours.
struct CalendarDayPage: View {
    let date: Date?
    var adding = false
    @ObservedObject private var store = CalendarStore.shared
    @ObservedObject private var asked = AskAnywhere.shared
    @State private var addingOpen = false
    @State private var began = false

    private var day: Date { store.day }

    var body: some View {
        NIPage(ask: NIAsk(placeholder: "Ask about your day", context: "The person is looking at their calendar for \(day.formatted(.dateTime.weekday(.wide).month(.wide).day().year()))."),
               refresh: { await store.load(day) }) {
            Button { AppRouter.shared.open(.calendar(.month)) } label: {
                HStack(spacing: 5) {
                    Text(day.formatted(.dateTime.month(.wide))).ni(.bar)
                    NIIcon("chevron-down", size: 16)
                }
                .foregroundStyle(NI.foreground).frame(minHeight: 44).contentShape(Rectangle())
            }
            .buttonStyle(.niPress)
            .accessibilityHint("Shows the month")
        } trailing: {
            NIRoundButton(icon: "plus", label: "New event") { addingOpen = true }
        } content: {
            CalendarWeek(day: $store.day).padding(.horizontal, -6).padding(.bottom, 16)
            if store.has(day) {
                CalendarHours(day: day, events: store.events(on: day))
                if let problem = store.problem { Text(problem).ni(.small).foregroundStyle(NI.quiet).padding(.top, 14) }
            } else if let problem = store.problem { NILoadFailed(message: problem) { Task { await store.load(day) } } }
            else { ProgressView().frame(maxWidth: .infinity).padding(.top, 60) }
        }
        .onAppear {
            guard !began else { return }
            began = true
            store.day = Calendar.current.startOfDay(for: date ?? Date())
            addingOpen = adding
            #if DEBUG
            if PreviewServer.value("-previewPage") == "PhNewEvent" { addingOpen = true }
            #endif
        }
        .task(id: day) { await store.load(day) }
        // The agent may have put something on it.
        .onChange(of: asked.answer) { _, answer in if answer == nil { Task { await store.load(day) } } }
        .sheet(isPresented: $addingOpen) { CalendarNewSheet(day: day) }
    }
}

/// Monday to Sunday. A swipe goes to the next week or the last.
private struct CalendarWeek: View {
    @Binding var day: Date

    var body: some View {
        HStack(spacing: 0) {
            ForEach(CalendarRules.week(of: day), id: \.self) { date in
                let on = Calendar.current.isDate(date, inSameDayAs: day)
                Button { day = date } label: {
                    VStack(spacing: 4) {
                        Text(date.formatted(.dateTime.weekday(.narrow))).font(.ni(12)).frame(height: 16).foregroundStyle(NI.quiet)
                        Text(date.formatted(.dateTime.day())).font(.custom("NIInter-Medium", fixedSize: 17))
                            .foregroundStyle(on ? NI.background : Calendar.current.isDateInToday(date) ? NISection.calendar.color : NI.foreground)
                            .frame(width: 40, height: 40)
                            .background { if on { Circle().fill(NI.foreground) } }
                    }
                    .frame(maxWidth: .infinity).contentShape(Rectangle())
                }
                .buttonStyle(.niPress)
                .accessibilityLabel(date.formatted(.dateTime.weekday(.wide).month(.wide).day()))
                .accessibilityAddTraits(on ? .isSelected : [])
            }
        }
        .contentShape(Rectangle())
        .simultaneousGesture(DragGesture(minimumDistance: 30).onEnded { drag in
            guard abs(drag.translation.width) > 60, abs(drag.translation.width) > abs(drag.translation.height) * 2 else { return }
            turn(drag.translation.width < 0 ? 7 : -7)
        })
        .accessibilityAction(named: "Next week") { turn(7) }
        .accessibilityAction(named: "Last week") { turn(-7) }
    }

    private func turn(_ days: Int) { day = Calendar.current.date(byAdding: .day, value: days, to: day) ?? day }
}

/// The hours of a day with its events where they fall, and a red line at now.
private struct CalendarHours: View {
    let day: Date
    let events: [CalendarEvent]
    private let tall: CGFloat = 62

    private var timed: [(event: CalendarEvent, span: CalendarRules.Span)] { events.filter { !$0.allDay }.compactMap { event in event.span.map { (event, $0) } } }
    private var whole: [CalendarEvent] { events.filter(\.allDay) }

    var body: some View {
        if !whole.isEmpty {
            VStack(spacing: 6) {
                ForEach(whole) { event in
                    Button { open(event) } label: { CalendarBlock(event: event, detail: "All day") }.buttonStyle(.niPress)
                }
            }
            .padding(.bottom, 20)
        }
        TimelineView(.everyMinute) { time in hours(now: time.date) }
    }

    private func hours(now: Date) -> some View {
        let spans = timed.map(\.span)
        let shown = CalendarRules.hours(spans, day: day, now: now)
        let columns = CalendarRules.columns(spans)
        return GeometryReader { room in
            let wide = room.size.width - 52 - 6
            ZStack(alignment: .topLeading) {
                NI.line.frame(width: 1).padding(.leading, 52)
                ForEach(shown.lowerBound..<shown.upperBound, id: \.self) { hour in
                    let y = CGFloat(hour - shown.lowerBound) * tall
                    Text(name(hour)).font(.custom("NIInter-Regular", fixedSize: 12)).foregroundStyle(NI.quiet).frame(height: 14).offset(y: y - 7).accessibilityHidden(true)
                    NI.line.frame(height: 1).padding(.leading, 53).offset(y: y)
                }
                ForEach(Array(timed.enumerated()), id: \.element.event.id) { index, item in
                    let top = place(item.span.start, shown), bottom = max(place(item.span.end, shown), top + 30)
                    let part = (wide - CGFloat(columns[index].of - 1) * 4) / CGFloat(columns[index].of)
                    Button { open(item.event) } label: { CalendarBlock(event: item.event, detail: detail(item.event, item.span), height: bottom - top - 2) }
                        .buttonStyle(.niPress)
                        .frame(width: part, height: bottom - top - 2)
                        .offset(x: 58 + CGFloat(columns[index].column) * (part + 4), y: top + 1)
                }
                if Calendar.current.isDate(now, inSameDayAs: day) {
                    HStack(spacing: 0) {
                        Circle().fill(NI.recordRed).frame(width: 10, height: 10)
                        NI.recordRed.frame(height: 2)
                    }
                    .padding(.leading, 47).offset(y: place(now, shown) - 5).allowsHitTesting(false).accessibilityHidden(true)
                }
            }
        }
        .frame(height: CGFloat(shown.upperBound - shown.lowerBound) * tall)
    }

    private func place(_ date: Date, _ shown: ClosedRange<Int>) -> CGFloat {
        let calendar = Calendar.current
        let hour: Double
        if date < day { hour = 0 }
        else if !calendar.isDate(date, inSameDayAs: day) { hour = 24 }
        else { hour = Double(calendar.component(.hour, from: date)) + Double(calendar.component(.minute, from: date)) / 60 }
        return CGFloat(hour - Double(shown.lowerBound)) * tall
    }

    private func name(_ hour: Int) -> String {
        if hour == 12, !CalendarRules.uses24(.current) { return "Noon" }
        return CalendarRules.clock(Calendar.current.date(bySettingHour: hour, minute: 0, second: 0, of: day) ?? day)
    }

    private func detail(_ event: CalendarEvent, _ span: CalendarRules.Span) -> String {
        [CalendarRules.range(span), event.place].compactMap(\.self).joined(separator: ", ")
    }

    private func open(_ event: CalendarEvent) { AppRouter.shared.open(.calendar(.event(id: event.id, on: day))) }
}

/// An event on the timeline.
private struct CalendarBlock: View {
    let event: CalendarEvent
    let detail: String
    var height: CGFloat = 50

    var body: some View {
        let small = height < 44
        VStack(alignment: .leading, spacing: 0) {
            Text(event.name).font(.ni(14, .semibold)).foregroundStyle(NI.foreground).lineLimit(1)
            if !small { Text(detail).font(.ni(13)).foregroundStyle(NI.quiet).lineLimit(height > 80 ? 3 : 1) }
        }
        .multilineTextAlignment(.leading)
        .padding(.horizontal, 11).padding(.vertical, small ? 3 : 6)
        .frame(maxWidth: .infinity, minHeight: height, maxHeight: height, alignment: .leading)
        .background(event.ink.opacity(0.13), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .background(NI.background, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .clipped()
        .contentShape(Rectangle())
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(event.name), \(detail)")
    }
}

extension CalendarEvent {
    /// Its calendar's own color where it has one.
    var ink: Color {
        guard let text = accountColor?.trimmingCharacters(in: CharacterSet(charactersIn: "#")), text.count == 6, let value = UInt32(text, radix: 16) else { return NISection.calendar.color }
        return NI.dyn(value, value)
    }

    /// Where it is, when that is a place and not a link to a call.
    var place: String? {
        guard let text = location?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty, !text.lowercased().hasPrefix("http") else { return nil }
        return text.components(separatedBy: "\n").joined(separator: ", ")
    }

    /// The call it is held on.
    var call: URL? {
        for text in [conferenceUrl, location] {
            if let text = text?.trimmingCharacters(in: .whitespacesAndNewlines), let url = URL(string: text), url.scheme?.lowercased() == "https" { return url }
        }
        return nil
    }
}
