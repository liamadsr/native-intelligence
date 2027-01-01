import SwiftUI

enum AgentsRoute: Hashable {
    case list
    /// The person's own agent: its work, and what it remembers.
    case mine, knows
    /// Name and model, and the pages it opens.
    case name, look, voice
    case agent(id: String)
    /// The conversation with one agent, where its jobs go.
    case thread(id: String)
    /// Something an agent does on a schedule.
    case flow(id: String)
    case new
}

struct AgentsPages: View {
    let route: AgentsRoute

    var body: some View {
        switch route {
        case .list: AgentsListPage()
        case .new: AgentsListPage(adding: true)
        case .mine: AgentHome()
        case .name: AgentNamePage()
        case .look: AgentLookPage()
        case .voice: AgentVoicePage()
        case .knows: AgentHome(part: .notes)
        case .agent(let id): AgentPage(id: id)
        case .thread(let id): AgentThreadPage(id: id)
        case .flow(let id): FlowPage(id: id)
        }
    }
}
