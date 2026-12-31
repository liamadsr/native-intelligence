import SwiftUI

enum AgentsRoute: Hashable {
    case list
    /// The person's own agent.
    case mine
    case name, look, voice, knows
    case agent(id: String)
    /// Something an agent does on a schedule.
    case flow(id: String)
    case new
}

struct AgentsPages: View {
    let route: AgentsRoute

    var body: some View {
        NIPage("Agents") { NIEmpty(title: "This page isn’t built yet.") }
    }
}
