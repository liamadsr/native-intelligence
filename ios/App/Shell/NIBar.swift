import Foundation

/// The two bottom bars the design has. This line is the whole switch: `.lists` brings the other one back,
/// with the agent at the top of Home.
@MainActor
enum NIBar {
    /// Home, Team chat and the agent, whose page holds what needs the person.
    case agent
    /// Home, To do and Made for you.
    case lists

    private static let chosen = NIBar.agent

    static let used: NIBar = {
        #if DEBUG
        switch PreviewServer.value("-previewBar") {
        case "agent": return .agent
        case "lists": return .lists
        default:
            // The design draws each page under one of the two.
            if let page = PreviewServer.value("-previewPage") { return page.hasPrefix("PhVar") ? .agent : .lists }
        }
        #endif
        return chosen
    }()
}
