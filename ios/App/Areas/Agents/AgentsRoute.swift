import SwiftUI

enum AgentsRoute: Hashable {
    case list
    /// The person's own agent.
    case mine
    case name, look, voice, knows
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
        case .mine: MyAgentPage()
        case .name: MyAgentPage(naming: true)
        case .look: AgentLookPage()
        case .voice: AgentVoicePage()
        case .knows: AgentKnowsPage()
        case .agent(let id): AgentPage(id: id)
        case .thread(let id): AgentThreadPage(id: id)
        case .flow(let id): FlowPage(id: id)
        }
    }
}
