import SwiftUI

/// Every agent: who is working, who is free, and what they do by themselves.
struct AgentsListPage: View {
    @StateObject private var load = KeptLoad { try await AgentsAPI.everyone() }
    @ObservedObject private var own = OwnAgent.shared
    @State var adding = false

    var body: some View {
        NIPage("Agents", ask: NIAsk(placeholder: "Hand something over", context: context), refresh: { await load.refresh() }) {
            NIRoundButton(icon: "plus", label: "New agent") { adding = true }
        } content: {
            KeptContent(load) { all in
                let working = all.roster.filter { !all.jobs(of: $0).isEmpty }
                let ready = all.roster.filter { all.jobs(of: $0).isEmpty }
                if all.roster.isEmpty { NIEmpty(title: "No agents yet.", detail: "Press the plus to add one.") }
                section("Working now", working, all)
                section("Ready", ready, all)
                if let repeating = all.flows {
                    flows("Every week", repeating.filter(\.isWeekly))
                    flows("Other times", repeating.filter { !$0.isWeekly })
                } else {
                    Text("Couldn’t load what runs by itself. Pull down to try again.").ni(.small).foregroundStyle(NI.quiet).padding(.top, 22)
                }
            }
        }
        .task { await own.refresh() }
        .sheet(isPresented: $adding) {
            SayWhatSheet(question: "What should it do?", examples: ["Answer reviews on Google every evening"]) { words in
                await AskAnywhere.shared.send(words, context: "I want a new agent. Make it, and tell me its name when it is ready. What it should do is in my message.")
            }
        }
    }

    @ViewBuilder private func section(_ title: String, _ seats: [AgentSeat], _ all: AgentsAPI.Everyone) -> some View {
        if !seats.isEmpty {
            NIListHead(title, count: seats.count).firstOnPage(title == "Working now" || !all.roster.contains { !all.jobs(of: $0).isEmpty })
            ForEach(seats) { seat in
                let jobs = all.jobs(of: seat)
                Button { AppRouter.shared.open(.agents(seat.isOwn ? .mine : .agent(id: seat.id))) } label: {
                    NIRow(title: seat.isOwn ? own.name : seat.name,
                          detail: Text(jobs.isEmpty ? seat.about : jobs.map { $0.title ?? "A job" }.joined(separator: ", "))) {
                        iOSAgentOrb(status: jobs.isEmpty ? .resting : .working, size: 28)
                    }
                }
                .buttonStyle(.niPress)
            }
        }
    }

    @ViewBuilder private func flows(_ title: String, _ flows: [AgentFlow]) -> some View {
        if !flows.isEmpty {
            NIListHead(title)
            ForEach(flows) { flow in
                Button { AppRouter.shared.open(.agents(.flow(id: flow.id))) } label: {
                    NIRow(title: flow.name, detail: Text(flow.description?.isEmpty == false ? flow.description! : flow.when), lead: {
                        NIIcon("workflow", size: 22).foregroundStyle(NISection.agents.color)
                    }) {
                        if flow.enabled == false { Text("Off") }
                    }
                }
                .buttonStyle(.niPress)
            }
        }
    }

    private var context: String {
        let names = load.value?.roster.prefix(20).map { "\($0.name) (\($0.id))" }.joined(separator: ", ") ?? ""
        return "The person is on the Agents page. Agents: \(names)."
    }
}

/// "What should it do?": said or typed, and handed over.
struct SayWhatSheet: View {
    let question: String
    /// Something to start from: a press puts it in the box.
    let examples: [String]
    let add: (String) async -> Bool
    @StateObject private var dictation = ChatDictationService()
    @ObservedObject private var recording = iOSRecordingService.shared
    @Environment(\.dismiss) private var dismiss
    @State private var text = ""
    @State private var sending = false
    @FocusState private var typing: Bool

    private var prompt: String {
        guard dictation.isListening else { return "Say it or type it" }
        return dictation.interimText.isEmpty ? "Listening" : dictation.interimText
    }
    private var words: String { text.trimmingCharacters(in: .whitespacesAndNewlines) }

    var body: some View {
        NISheet {
            HStack(spacing: 18) {
                iOSAgentOrb(status: dictation.isListening ? .listening : .resting, size: 40)
                Text(question).font(.ni(20, .semibold)).accessibilityAddTraits(.isHeader)
            }
            .padding(.leading, 8).padding(.bottom, 10)
            ForEach(examples, id: \.self) { example in
                Button { text = example; typing = true } label: {
                    Text("“\(example)”").ni(.bodyStrong).multilineTextAlignment(.leading)
                        .padding(.horizontal, 16).padding(.vertical, 12)
                        .frame(maxWidth: .infinity, minHeight: 48, alignment: .leading)
                        .niRaised(RoundedRectangle(cornerRadius: 24, style: .continuous))
                }
                .buttonStyle(.niPress)
                .accessibilityHint("Puts these words in the box")
                .padding(.top, 8)
            }
            HStack(alignment: .bottom, spacing: 0) {
                TextField("", text: $text, prompt: Text(prompt).foregroundStyle(NI.quiet), axis: .vertical)
                    .accessibilityLabel(question)
                    .font(.ni(16)).lineLimit(1...5).focused($typing)
                    .padding(.leading, 16).padding(.vertical, 12)
                Button { dictation.isListening ? dictation.stop() : dictation.start() } label: {
                    NIIcon("mic").foregroundStyle(dictation.isListening ? NI.recordRed : NI.foreground).frame(width: 44, height: 44)
                }
                .buttonStyle(.niPress)
                .disabled(recording.hasActiveSession)
                .opacity(recording.hasActiveSession ? 0.35 : 1)
                .accessibilityLabel(dictation.isListening ? "Stop dictating" : "Dictate")
                Button { hand() } label: {
                    Text("Add").font(.ni(15, .semibold)).foregroundStyle(NI.onPrimary)
                        .padding(.horizontal, 18).frame(height: 42).background(NI.primary, in: Capsule())
                }
                .buttonStyle(.niPress)
                .disabled(sending || words.isEmpty)
                .opacity(sending ? 0.4 : 1)
            }
            .padding(5)
            .niRaised(RoundedRectangle(cornerRadius: 27, style: .continuous))
            .padding(.top, 14)
            if let problem = dictation.errorMessage { Text(problem).ni(.small).foregroundStyle(NI.quiet).padding(.top, 8) }
        }
        .task { dictation.onFinalText = { said in text = [text, said].filter { !$0.isEmpty }.joined(separator: " ") } }
        .onDisappear { dictation.stop() }
    }

    private func hand() {
        dictation.stop()
        sending = true
        Task {
            // The answer comes up in its own sheet, so this one closes first.
            let words = words
            dismiss()
            try? await Task.sleep(for: .milliseconds(450))
            if !(await add(words)) { AskDrafts.shared.offered = words }
            sending = false
        }
    }
}
