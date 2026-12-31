import SwiftUI

/// "When instead?": other times that are free.
struct CalendarTimeSheet: View {
    let event: CalendarEvent
    let pick: (CalendarRules.Span) -> Void
    @ObservedObject private var store = CalendarStore.shared
    @State private var ready = false
    @State private var own: Date
    @State private var choosing = false
    @Environment(\.dismiss) private var dismiss

    init(event: CalendarEvent, pick: @escaping (CalendarRules.Span) -> Void) {
        self.event = event
        self.pick = pick
        // The picker starts at the next full hour where the event has already begun.
        let hour = Calendar.current.nextDate(after: Date(), matching: DateComponents(minute: 0), matchingPolicy: .nextTime) ?? Date()
        _own = State(initialValue: max(event.span?.start ?? hour, hour))
    }

    private var slots: [CalendarRules.Slot] {
        guard let span = event.span else { return [] }
        let first = max(Calendar.current.startOfDay(for: span.start), Calendar.current.startOfDay(for: Date()))
        let days = (0...14).compactMap { Calendar.current.date(byAdding: .day, value: $0, to: first) }.filter(store.has)
        let busy = days.flatMap(store.events).filter { $0.id != event.id && $0.transparent != true && !$0.allDay }.compactMap(\.span)
        return CalendarRules.otherTimes(for: span, busy: busy).filter { slot in days.contains { Calendar.current.isDate($0, inSameDayAs: slot.span.start) } }
    }

    var body: some View {
        NISheet {
            Text("When instead?").font(.ni(20, .semibold)).padding(.top, 4).padding(.bottom, 8).accessibilityAddTraits(.isHeader)
            if choosing {
                DatePicker("New time", selection: $own, in: Date()...).labelsHidden().datePickerStyle(.compact).padding(.vertical, 10)
                Button("Move it") { take(own) }.buttonStyle(.niPrimary).padding(.top, 8)
            } else if !ready {
                ProgressView().frame(maxWidth: .infinity).padding(.vertical, 40)
            } else {
                ForEach(slots) { slot in
                    Button { take(slot.span.start) } label: { NIRow(title: title(slot.span.start), detail: Text(slot.detail)) }.buttonStyle(.niPress)
                }
                Button { choosing = true } label: { NIRow(title: "Another time", line: false) }.buttonStyle(.niPress)
            }
            if !event.guests.isEmpty {
                Text(event.provider == "microsoft" ? "Outlook emails everyone who is invited." : "It moves on everyone’s calendar. They don’t get an email, so tell them yourself.")
                    .ni(.small).foregroundStyle(NI.quiet).padding(.top, 10)
            }
        }
        .task {
            // Another day's time is only offered once that day has been read.
            await store.load(event.span?.start ?? Date())
            if let start = event.span?.start, let ahead = Calendar.current.date(byAdding: .day, value: 14, to: max(start, Date())) { await store.load(ahead) }
            ready = true
        }
    }

    private func title(_ start: Date) -> String {
        let clock = CalendarRules.clock(start), day = CalendarRules.day(start)
        return switch day {
        case "Today": "\(clock) today"
        case "Tomorrow": "\(clock) tomorrow"
        default: "\(clock), \(day)"
        }
    }

    private func take(_ start: Date) {
        guard let span = event.span else { return }
        dismiss()
        pick(CalendarRules.Span(start: start, end: start.addingTimeInterval(span.end.timeIntervalSince(span.start))))
    }
}

struct CalendarMoreSheet: View {
    enum Choice { case time, invite, off }
    let event: CalendarEvent
    let choose: (Choice) -> Void
    @ObservedObject private var store = CalendarStore.shared

    var body: some View {
        let off = store.canChange(event)
        NISheet {
            if store.canMove(event) { NISheetRow(icon: "clock", title: "Change the time") { choose(.time) } }
            // The server can't add a guest, the calendar it is in can.
            if event.htmlLink != nil { NISheetRow(icon: "user-plus", title: "Invite someone", detail: event.provider == "microsoft" ? "Opens it in Outlook" : "Opens it in Google Calendar") { choose(.invite) } }
            if off { NISheetRow(icon: "trash-2", title: "Call it off") { choose(.off) } }
        }
    }
}

/// A new event, said or typed. The agent reads the words and puts it on the calendar.
struct CalendarNewSheet: View {
    let day: Date
    @State private var words = ""
    @StateObject private var dictation = ChatDictationService()
    @FocusState private var typing: Bool
    @Environment(\.dismiss) private var dismiss

    private var text: String { words.trimmingCharacters(in: .whitespacesAndNewlines) }
    private let example = "Coffee on Friday at 9"

    var body: some View {
        NISheet {
            HStack(spacing: 18) {
                iOSAgentOrb(status: .listening, size: 40)
                Text("What’s it for, and when?").font(.ni(20, .semibold)).accessibilityAddTraits(.isHeader)
            }
            .padding(.top, 6).padding(.bottom, 10).padding(.leading, 8)
            Button { words = example; typing = true } label: { MailExample(words: example) }.buttonStyle(.niPress).padding(.top, 8)
            HStack(alignment: .bottom, spacing: 0) {
                TextField("", text: $words, prompt: Text(prompt).foregroundStyle(NI.quiet), axis: .vertical)
                    .font(.ni(16)).lineLimit(1...4).focused($typing)
                    .padding(.vertical, 16).padding(.leading, 16)
                    .accessibilityLabel("New event")
                Button { dictation.isListening ? dictation.stop() : dictation.start() } label: {
                    NIIcon("mic", size: 21).foregroundStyle(dictation.isListening ? NI.recordRed : NI.foreground).frame(width: 44, height: 44)
                }
                .buttonStyle(.niPress).padding(.bottom, 5)
                .accessibilityLabel(dictation.isListening ? "Stop dictating" : "Dictate")
                Button(action: add) {
                    Text("Add").font(.ni(15, .semibold)).foregroundStyle(NI.onPrimary).padding(.horizontal, 17).frame(height: 42).background(NI.primary, in: Capsule())
                }
                .buttonStyle(.niPress).padding(.bottom, 6)
                .disabled(text.isEmpty)
            }
            .padding(.trailing, 6)
            .frame(minHeight: 54)
            .niRaised(RoundedRectangle(cornerRadius: 27, style: .continuous))
            .padding(.top, 14)
            if let problem = dictation.errorMessage { Text(problem).ni(.caption).foregroundStyle(NI.quiet).padding(.top, 8) }
        }
        .onAppear { dictation.onFinalText = { heard in words = words.isEmpty ? heard : words + " " + heard } }
        .onDisappear { dictation.stop() }
    }

    private var prompt: String {
        guard dictation.isListening else { return "Say it or type it" }
        return dictation.interimText.isEmpty ? "Listening" : dictation.interimText
    }

    private func add() {
        let said = text
        guard !said.isEmpty else { return }
        dictation.stop()
        dismiss()
        let about = "The person is adding an event to their calendar, looking at \(day.formatted(.dateTime.weekday(.wide).month(.wide).day().year())). Their words are the event. Inviting someone emails them, so ask before you do."
        Task {
            // The answer comes up in a sheet of its own, once this one is gone.
            try? await Task.sleep(for: .milliseconds(450))
            if await !AskAnywhere.shared.send(said, context: about) { AskDrafts.shared.offered = said }
        }
    }
}
