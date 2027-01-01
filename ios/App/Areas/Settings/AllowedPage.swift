import SwiftUI

/// What the agent does without asking, as the server keeps it, and what always waits for a press.
struct AllowedPage: View {
    @ObservedObject private var own = OwnAgent.shared
    @StateObject private var earned = KeptLoad { try await SettingsAPI.earned() }
    /// Turned off on this visit: they stay in sight, so a slip can be taken back.
    @State private var off: [EarnedKind] = []
    @State private var busy: Set<String> = []

    private var kinds: [EarnedKind] {
        let on = earned.value?.allowed ?? []
        return on + (earned.value?.offered ?? []) + off.filter { kind in !(earned.value?.shown.contains { $0.key == kind.key } ?? false) }
    }

    var body: some View {
        NIPage("What \(own.name) can do", refresh: { await earned.refresh() }) {
            NIGroup("Without asking") {
                NIGroupRow(title: "Send to people you already write to", detail: "When you say “send it”. You get a minute to undo.", opens: false)
                ForEach(kinds) { kind in
                    Toggle(isOn: Binding(get: { isOn(kind) }, set: { turn(kind, on: $0) })) {
                        NIGroupRow(title: kind.label ?? "Something you allowed", detail: kind.level == "tell" ? "It tells you each time" : nil, opens: false)
                    }
                    .toggleStyle(NISwitchStyle())
                    .disabled(busy.contains(kind.key))
                }
            }
            if let problem = earned.problem {
                Text("What you allowed couldn’t be loaded. \(AppAPI.words(problem))").ni(.small).foregroundStyle(NI.quiet).padding(.horizontal, 16).padding(.top, 12)
            } else if earned.value != nil, kinds.isEmpty {
                Text("Nothing else yet. When \(own.name) has done one kind of work right enough times, you can let it go ahead, and the switch shows up here.")
                    .ni(.small).foregroundStyle(NI.quiet).padding(.horizontal, 16).padding(.top, 12)
            }
            NIGroup("Always waits for your press", inset: 37) {
                NIGroupRow(icon: "hand", title: "Writing to someone new", opens: false)
                NIGroupRow(icon: "hand", title: "Anything with money in it", opens: false)
                NIGroupRow(icon: "hand", title: "Paying", detail: "It asks for Face ID too", opens: false)
            }
        }
        .task { await own.refresh() }
        .task { await earned.refresh() }
    }

    private func isOn(_ kind: EarnedKind) -> Bool { earned.value?.allowed.contains { $0.key == kind.key } ?? false }

    private func turn(_ kind: EarnedKind, on: Bool) {
        busy.insert(kind.key)
        Task {
            do {
                try await SettingsAPI.decide(kind, on ? "hand_over" : "revoke")
                if !on, !off.contains(where: { $0.key == kind.key }) { off.append(kind.asking) }
                Toasts.shared.show(on ? "\(own.name) goes ahead, and tells you." : "It asks you first again.")
            } catch { Toasts.shared.show(AppAPI.words(error)) }
            await earned.refresh()
            busy.remove(kind.key)
        }
    }
}
