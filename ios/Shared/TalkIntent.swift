import AppIntents

/// "Talk with your agent" for the widget, the Action button and Shortcuts: opens the app with the talk started.
/// The widget only needs the type to build its button; the app does the work.
struct TalkIntent: AppIntent {
    static let title: LocalizedStringResource = "Talk with your agent"
    static let description = IntentDescription("Opens Native Intelligence and starts a talk with your agent.")
    static let openAppWhenRun = true

    /// Set by the app at launch. Nil means this isn't the app.
    @MainActor static var start: (@MainActor () async -> Void)?

    @MainActor
    func perform() async throws -> some IntentResult {
        await Self.start?()
        return .result()
    }
}
