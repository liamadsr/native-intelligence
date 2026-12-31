import SwiftUI

/// The month: which days have something, and what is coming up.
struct CalendarMonthPage: View {
    @ObservedObject private var store = CalendarStore.shared
    @State private var month: Date?
    @State private var addingOpen = false

    private var shown: Date { month ?? store.day }

    var body: some View {
        NIPage(shown.formatted(.dateTime.month(.wide).year()),
               ask: NIAsk(placeholder: "Ask about your month", context: "The person is looking at their calendar for \(shown.formatted(.dateTime.month(.wide).year()))."),
               refresh: { await store.load(shown) }) {
            NIRoundButton(icon: "plus", label: "New event") { addingOpen = true }
        } content: {
            grid.padding(.horizontal, -6).padding(.top, 4)
            if store.has(shown) {
                let coming = Array(store.coming(in: shown).prefix(20))
                NIListHead("Coming up")
                if coming.isEmpty { Text("Nothing more this month.").ni(.sub).foregroundStyle(NI.quiet).padding(.top, 6) }
                ForEach(coming) { event in
                    Button { AppRouter.shared.open(.calendar(.event(id: event.id, on: event.span?.start ?? shown))) } label: {
                        NIRow(title: event.name, detail: Text(when(event)), line: event.id != coming.last?.id, lead: { NISectionIcon(.calendar, size: 22) })
                    }
                    .buttonStyle(.niPress)
                }
            } else if let problem = store.problem { NILoadFailed(message: problem) { Task { await store.load(shown) } } }
            else { ProgressView().frame(maxWidth: .infinity).padding(.top, 40) }
        }
        .task(id: shown) { await store.load(shown) }
        .sheet(isPresented: $addingOpen) { CalendarNewSheet(day: store.day) }
    }

    private var grid: some View {
        let days = CalendarRules.month(of: shown)
        return LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 0), count: 7), spacing: 0) {
            ForEach(Array(CalendarRules.week(of: shown).enumerated()), id: \.offset) { _, day in
                Text(day.formatted(.dateTime.weekday(.narrow))).font(.ni(13)).foregroundStyle(NI.quiet).frame(height: 28).accessibilityHidden(true)
            }
            ForEach(Array(days.enumerated()), id: \.offset) { _, day in
                if let day { cell(day) } else { Color.clear.frame(height: 48).accessibilityHidden(true) }
            }
        }
        .contentShape(Rectangle())
        .simultaneousGesture(DragGesture(minimumDistance: 30).onEnded { drag in
            guard abs(drag.translation.width) > 60, abs(drag.translation.width) > abs(drag.translation.height) * 2 else { return }
            turn(drag.translation.width < 0 ? 1 : -1)
        })
        .accessibilityAction(named: "Next month") { turn(1) }
        .accessibilityAction(named: "Last month") { turn(-1) }
    }

    private func cell(_ day: Date) -> some View {
        let on = Calendar.current.isDate(day, inSameDayAs: store.day)
        let count = store.events(on: day).count
        return Button { open(day) } label: {
            Text(day.formatted(.dateTime.day())).font(.custom(on ? "NIInter-SemiBold" : "NIInter-Regular", fixedSize: 17))
                .foregroundStyle(on ? NI.background : NI.foreground)
                .frame(maxWidth: .infinity).frame(height: 48)
                .background { if on { Circle().fill(NI.foreground).frame(width: 40, height: 40) } }
                .overlay(alignment: .bottom) { if count > 0 { Circle().fill(NISection.calendar.color).frame(width: 5, height: 5).padding(.bottom, 3) } }
                .contentShape(Rectangle())
        }
        .buttonStyle(.niPress)
        .accessibilityLabel(day.formatted(.dateTime.weekday(.wide).month(.wide).day()))
        .accessibilityValue(count == 0 ? "Nothing" : count == 1 ? "1 event" : "\(count) events")
        .accessibilityAddTraits(on ? .isSelected : [])
    }

    private func when(_ event: CalendarEvent) -> String {
        guard let span = event.span else { return "" }
        let day = CalendarRules.day(span.start)
        return event.allDay ? day : "\(day), \(CalendarRules.range(span))"
    }

    private func turn(_ by: Int) {
        guard let first = Calendar.current.dateInterval(of: .month, for: shown)?.start else { return }
        month = Calendar.current.date(byAdding: .month, value: by, to: first)
    }

    /// The day page is usually the one under this.
    private func open(_ day: Date) {
        store.day = Calendar.current.startOfDay(for: day)
        let path = AppRouter.shared.path
        switch path.dropLast().last {
        case .calendar(.day), .calendar(.new): AppRouter.shared.back()
        default: AppRouter.shared.open(.calendar(.day(day)))
        }
    }
}
