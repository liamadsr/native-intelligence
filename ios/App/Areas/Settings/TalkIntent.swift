import AppIntents

/// "Talk with your agent" for the Action button and Shortcuts: opens the app with the talk started.
struct TalkIntent: AppIntent {
    static let title: LocalizedStringResource = "Talk with your agent"
    static let description = IntentDescription("Opens Native Intelligence and starts a talk with your agent.")
    static let openAppWhenRun = true

    @MainActor
    func perform() async throws -> some IntentResult {
        // A press can start the app: the session comes a moment later.
        for _ in 0..<50 where !SupabaseManager.shared.isAuthenticated || AppAPI.workspace == nil { try await Task.sleep(for: .milliseconds(100)) }
        guard SupabaseManager.shared.isAuthenticated, AppAPI.workspace != nil else { return .result() }
        AgentCall.shared.start()
        // Refused during a recording or a call: the page the person was on stays.
        if AgentCall.shared.isOn { AppRouter.shared.go(to: .home) }
        return .result()
    }
}
