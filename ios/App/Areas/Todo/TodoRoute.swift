import SwiftUI

enum TodoRoute: Hashable {
    /// Something that needs the person: a card, or a job that stopped to ask. The rest follow it, "1 of 3".
    case needs(id: String)
    /// One of the person's own.
    case action(id: UUID)
    /// Something an agent is on, or has finished.
    case work(id: String)
}

struct TodoPages: View {
    let route: TodoRoute

    var body: some View {
        NIPage("To do") { NIEmpty(title: "This page isn’t built yet.") }
    }
}
