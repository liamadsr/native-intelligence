import SwiftUI

/// Who a row of the picker is: the small sign every list of agents has, never
/// a moving orb a row.
private struct iOSAgentMark: View {
    let isAgent: Bool
    var body: some View {
        Image(systemName: isAgent ? "square.stack.3d.up" : "sparkles")
            .font(.title3)
            .foregroundStyle(isAgent ? Color.secondary : Color.accentColor)
            .frame(width: 40, height: 40)
            .background(Color(.secondarySystemBackground), in: Circle())
            .accessibilityHidden(true)
    }
}

struct iOSAgentPicker: View {
    @ObservedObject var viewModel: iOSEveChatViewModel
    @Environment(\.dismiss) private var dismiss
    @State private var search = ""
    var body: some View {
        NavigationStack {
            List {
                Button { select(nil) } label: { row(nil) }.buttonStyle(.plain)
                if viewModel.isLoadingAgents { ProgressView("Loading agents…") }
                if let error = viewModel.agentLoadError {
                    Section { Text(error).foregroundStyle(.secondary); Button("Try again") { Task { await viewModel.loadAgents() } } }
                }
                ForEach([iOSChatAgent.Kind.teammate, .persona], id: \.rawValue) { kind in
                    let matches = viewModel.agents.filter { $0.kind == kind && (search.isEmpty || $0.name.localizedCaseInsensitiveContains(search) || $0.detail.localizedCaseInsensitiveContains(search)) }
                    if !matches.isEmpty {
                        Section(kind == .teammate ? "Your agents" : "Personas") {
                            ForEach(matches) { agent in Button { select(agent) } label: { row(agent) }.buttonStyle(.plain) }
                        }
                    }
                }
                if !viewModel.isLoadingAgents && viewModel.agents.isEmpty && viewModel.agentLoadError == nil {
                    Text("Agents you add to this workspace appear here.").foregroundStyle(.secondary)
                }
            }
            .searchable(text: $search, prompt: "Find an agent")
            .navigationTitle("Choose an agent")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
            .task { await viewModel.loadAgents() }
        }
    }
    private func select(_ agent: iOSChatAgent?) {
        dismiss()
        Task { await viewModel.selectAgent(agent) }
    }
    private func row(_ agent: iOSChatAgent?) -> some View {
        HStack(spacing: 12) {
            iOSAgentMark(isAgent: agent != nil)
            VStack(alignment: .leading, spacing: 3) {
                Text(agent?.name ?? "Native Intelligence").font(.body.weight(.medium)).foregroundStyle(.primary)
                Text(agent?.detail ?? "Your everyday assistant").font(.caption).foregroundStyle(.secondary).lineLimit(2)
            }
            Spacer()
            if agent?.id == viewModel.selectedAgent?.id { Image(systemName: "checkmark").foregroundStyle(Color.accentColor) }
        }
        .padding(.vertical, 4)
    }
}

struct iOSAgentProfile: View {
    let agent: iOSChatAgent
    var working: Bool
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        NavigationStack {
            VStack(spacing: 16) {
                iOSAgentOrb(status: working ? .working : .resting, size: 180).padding(.vertical, 24)
                Text(agent.name).font(.system(size: 30, design: .serif))
                Text(agent.detail).font(.body).foregroundStyle(.secondary).multilineTextAlignment(.center)
                Label(working ? "Working on your reply" : "Ready to help", systemImage: working ? "ellipsis" : "bubble.left")
                    .font(.subheadline).foregroundStyle(.secondary).padding(.top, 8)
                Spacer(minLength: 0)
            }
            .padding(24)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        }
        .presentationDetents([.medium, .large])
    }
}

struct iOSEveInputCard: View {
    let request: EveInputRequest
    let busy: Bool
    let onAnswer: (String?, String?) -> Void
    @State private var answer = ""
    @State private var questionAnswers: [Int: String] = [:]

    private var responseText: String {
        if request.questions.isEmpty { return answer.trimmingCharacters(in: .whitespacesAndNewlines) }
        return request.questions.enumerated().compactMap { index, question in
            guard let answer = questionAnswers[index]?.trimmingCharacters(in: .whitespacesAndNewlines), !answer.isEmpty else { return nil }
            return "\(question["question"] as? String ?? "Question"): \(answer)"
        }.joined(separator: "\n")
    }
    private var hasAnswers: Bool {
        request.questions.isEmpty ? !responseText.isEmpty : request.questions.indices.allSatisfy {
            !(questionAnswers[$0] ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        }
    }
    private func isDecline(_ option: EveInputRequest.Option) -> Bool {
        option.isDestructive || ["cancel", "deny"].contains(option.id)
    }
    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(request.questions.isEmpty ? request.prompt : "A question for you").font(.headline)
            ForEach(Array(request.questions.enumerated()), id: \.offset) { index, question in
                if let prompt = question["question"] as? String { Text(prompt).font(.subheadline.weight(.medium)) }
                if let options = question["options"] as? [[String: Any]] {
                    ForEach(Array(options.enumerated()), id: \.offset) { _, option in
                        if let label = option["label"] as? String {
                            Button { questionAnswers[index] = label } label: {
                                HStack {
                                    Text(label).multilineTextAlignment(.leading)
                                    Spacer()
                                    if questionAnswers[index] == label { Image(systemName: "checkmark") }
                                }
                            }
                            .buttonStyle(.bordered)
                            .disabled(busy)
                        }
                    }
                }
                TextField("Your answer", text: Binding(get: { questionAnswers[index] ?? "" }, set: { questionAnswers[index] = $0 }), axis: .vertical)
                    .textFieldStyle(.roundedBorder).disabled(busy)
            }
            if request.allowsText && request.questions.isEmpty {
                TextField("Your answer", text: $answer, axis: .vertical).textFieldStyle(.roundedBorder).disabled(busy)
            }
            ForEach(request.options) { option in
                Button(role: isDecline(option) ? .destructive : nil) {
                    onAnswer(option.id, responseText.isEmpty ? nil : responseText)
                } label: {
                    Text(!request.questions.isEmpty && !isDecline(option) ? "Send answer" : option.label).frame(maxWidth: .infinity)
                }
                .buttonStyle(.bordered)
                .disabled(busy || (!request.questions.isEmpty && !isDecline(option) && !hasAnswers))
            }
            if request.options.isEmpty && request.allowsText {
                Button("Send answer") { onAnswer(nil, responseText) }.disabled(busy || !hasAnswers)
            }
        }
        .padding(16).background(Color(.secondarySystemBackground), in: RoundedRectangle(cornerRadius: 18))
    }
}
