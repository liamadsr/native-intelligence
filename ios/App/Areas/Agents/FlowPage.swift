import SwiftUI

/// Something an agent does by itself: when, what, and how it went.
struct FlowPage: View {
    let id: String
    @StateObject private var load: KeptLoad<(flow: AgentFlow, runs: [AgentFlowRun]?, ownerOnly: Bool)>
    @State private var on: Bool?

    init(id: String) {
        self.id = id
        _load = StateObject(wrappedValue: KeptLoad { try await AgentsAPI.flow(id) })
    }

    private var ask: NIAsk {
        let name = load.value?.flow.name ?? ""
        return NIAsk(placeholder: load.value?.flow.isWeekly == true ? "“Make it Saturday”" : "Ask, or change it",
                     context: "The person is on the page of the automation “\(name)” (flow id \(id)). A change they ask for is about this one.")
    }

    var body: some View {
        NIPage(leading: .back, ask: ask, refresh: { await load.refresh() }) { EmptyView() } trailing: { EmptyView() } content: {
            KeptContent(load) { found in
                let flow = found.flow
                let about = flow.description?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
                PageHeading(title: flow.name, detail: about.isEmpty ? "\(flow.when)." : "\(flow.when). \(about)")
                    .padding(.bottom, 14)
                StepLine(text: flow.when.replacingOccurrences(of: "Every ", with: "").capitalizedFirst) {
                    NIIcon(flow.triggerType == "schedule" ? "calendar-clock" : "zap", size: 20).foregroundStyle(NISection.calendar.color)
                }
                ForEach(flow.actions ?? []) { step in
                    StepLine(text: step.words, detail: step.enabled == false ? "Off" : nil) {
                        NIIcon(step.icon, size: 20).foregroundStyle(NI.Ink.green)
                    }
                }
                NIListHead("Last times")
                if found.runs?.isEmpty != false { Text(found.runs == nil ? "Couldn’t load the last times." : found.ownerOnly ? "Only its owner sees when it ran." : "It hasn’t run yet.").ni(.body).foregroundStyle(NI.quiet).padding(.vertical, 9) }
                ForEach(found.runs ?? []) { run in
                    NIRow(title: AppAPI.date(run.firedAt)?.formatted(.dateTime.weekday(.wide).month(.wide).day()) ?? "One time", detail: Text(run.line))
                }
                VStack(spacing: 0) {
                    NI.line.frame(height: 1)
                    Toggle(isOn: Binding(get: { on ?? (flow.enabled == true) }, set: { turn($0) })) { NIRow(title: "On", line: false) }
                        .toggleStyle(NISwitchStyle())
                    NI.line.frame(height: 1)
                }
                .padding(.top, 18)
            }
        }
    }

    private func turn(_ new: Bool) {
        let before = on ?? load.value?.flow.enabled
        on = new
        Task {
            do {
                let now = try await AgentsAPI.turn(id, on: new)
                await load.refresh()
                on = nil
                if new, now.flow.enabled != true {
                    Toasts.shared.show(now.awaitingOwner.map { "\($0) has to say yes first. It is off until then." } ?? "It stays off: its time is already past.")
                }
            } catch {
                on = before
                Toasts.shared.show(AppAPI.words(error))
            }
        }
    }
}

extension String {
    fileprivate var capitalizedFirst: String { prefix(1).uppercased() + dropFirst() }
}
