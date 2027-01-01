import SwiftUI

/// The person's captures, by day. Each says what came of it, so it rarely has to be opened.
struct CapturesHome: View {
    @ObservedObject private var store = CaptureStore.shared
    @State private var searching = false
    @State private var words = ""
    @FocusState private var typing: Bool

    private var found: [Note] {
        store.shown.filter { CapturesRules.matches(words, in: [$0.title, $0.aiSummary, $0.summary, $0.content, $0.userNotes, $0.transcript]) }
    }

    private var days: [(day: Date, captures: [Note])] {
        Dictionary(grouping: found) { Calendar.current.startOfDay(for: CaptureStore.day($0)) }.map { ($0.key, $0.value) }.sorted { $0.day > $1.day }
    }

    var body: some View {
        NIPage("Captures", ask: NIAsk(placeholder: "Ask what was said", context: "The person is on their captures (recorded meetings and thoughts)."),
               refresh: { await store.refresh() }) {
            NIRoundButton(icon: searching ? "x" : "search", label: searching ? "Stop searching" : "Search what was said") {
                searching.toggle()
                words = ""
                typing = searching
            }
        } content: {
            if searching { FindField(prompt: "Search what was said", words: $words).focused($typing) }
            if store.shown.isEmpty {
                if let problem = store.problem { NILoadFailed(message: problem) { Task { await store.refresh() } } }
                else if store.loaded { NIEmpty(title: "No captures yet", detail: "Press the red button to record a meeting or a thought.") }
                else { ProgressView().frame(maxWidth: .infinity).padding(.top, 40) }
            } else if found.isEmpty {
                NIEmpty(title: words.isEmpty ? "No captures yet" : "Nobody said that")
            }
            LazyVStack(alignment: .leading, spacing: 0) {
                ForEach(days, id: \.day) { day in
                    NIListHead(CapturesRules.head(day.day))
                    ForEach(day.captures) { capture in
                        Button { AppRouter.shared.open(.captures(.capture(id: capture.id))) } label: { CaptureRow(capture: capture) }.buttonStyle(.niPress)
                    }
                }
            }
        }
        .task { await store.refresh() }
    }
}

/// A line to look for something in a page.
struct FindField: View {
    let prompt: String
    @Binding var words: String
    /// Said by VoiceOver, where the prompt alone doesn't say what is searched.
    var label: String?

    var body: some View {
        HStack(spacing: 10) {
            NIIcon("search", size: 18).foregroundStyle(NI.quiet)
            TextField("", text: $words, prompt: Text(prompt).foregroundStyle(NI.quiet)).font(.ni(16)).autocorrectionDisabled().submitLabel(.search)
                .accessibilityLabel(label ?? prompt)
        }
        .padding(.horizontal, 16)
        .frame(minHeight: 48)
        .background(NI.tintHover, in: Capsule())
        .foregroundStyle(NI.foreground)
    }
}

private struct CaptureRow: View {
    let capture: Note

    var body: some View {
        CaptureLine(title: capture.title, detail: detail, others: capture.others, trail: CapturesRules.length(capture.durationSeconds))
    }

    private var detail: Text? {
        switch NotesState(capture) {
        case .writing: Text("Writing the notes")
        case .held: Text("On this phone until there’s a signal")
        case .interrupted: Text("\(Text("It stopped early").foregroundStyle(NI.Ink.amber).fontWeight(.medium))\nPress to write up what’s there")
        case .stalled: Text("\(Text("No notes yet").foregroundStyle(NI.Ink.amber).fontWeight(.medium))\nPress to have them written")
        default: (CapturesRules.outcome(capture.summaryWords) ?? CapturesRules.outcome(capture.userNotes)).map { Text($0) }
        }
    }
}

/// A capture in a list: who it was with, its name, what came of it.
struct CaptureLine: View {
    let title: String
    let detail: Text?
    let others: [String]
    let trail: String?

    var body: some View {
        HStack(alignment: .top, spacing: 14) {
            face
            VStack(alignment: .leading, spacing: 1) {
                Text(title).ni(.bodyMedium)
                if let detail { detail.ni(.small).foregroundStyle(NI.quiet).lineLimit(2) }
            }
            .multilineTextAlignment(.leading)
            .frame(maxWidth: .infinity, alignment: .leading)
            if let trail { Text(trail).font(.ni(13)).foregroundStyle(NI.quiet).padding(.top, 2) }
        }
        .foregroundStyle(NI.foreground)
        .padding(.vertical, 12)
        .frame(minHeight: 64, alignment: .top)
        .overlay(alignment: .bottom) { NI.line.frame(height: 1) }
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }

    /// Who it was with, by their letters; a group; or a thought said alone.
    @ViewBuilder private var face: some View {
        if others.count == 1 { NIAvatar(name: others[0]) }
        else {
            NIIcon(others.count > 1 ? "users" : "audio-lines", size: 18)
                .frame(width: 40, height: 40).background(NI.tintActive, in: Circle())
        }
    }
}

extension Note {
    /// Everyone in it but the person.
    @MainActor var others: [String] {
        let mine = SupabaseManager.shared.currentUser?.email?.lowercased()
        let me = SupabaseManager.shared.personName.lowercased()
        return participants.compactMap { person in
            if let address = person.email?.lowercased(), !address.isEmpty, address == mine { return nil }
            guard let name = [person.name, person.email].compactMap({ $0 }).first(where: { !$0.isEmpty }) else { return nil }
            return name.lowercased() == me ? nil : name
        }
    }

    /// The summary, without what it lists: decisions and next steps have places of their own.
    var summaryWords: String { MeetingSummarySections.parse(from: aiSummary ?? content ?? summary ?? "").summary ?? "" }
}
