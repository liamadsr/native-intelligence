import SwiftUI

enum TodoRoute: Hashable {
    /// Something that needs the person: a card, or a job that stopped to ask. The rest follow it, "1 of 3".
    case needs(id: String)
    /// One of the person's own.
    case action(id: UUID)
    /// Something an agent is on, or has finished.
    case work(id: String)
    /// Everything that came in.
    case incoming
    /// What is done.
    case done
}

struct TodoPages: View {
    let route: TodoRoute

    var body: some View {
        switch route {
        case .needs(let id): NeedsPage(id: id)
        case .action(let id): MinePage(id: id)
        case .work(let id): WorkPage(id: id)
        case .incoming: IncomingPage()
        case .done: DonePage()
        }
    }
}

/// Whether the app was opened on a design page that is a sheet over another one.
@MainActor
func previewOpens(_ page: String) -> Bool {
    #if DEBUG
    PreviewServer.on && PreviewServer.value("-previewPage") == page
    #else
    false
    #endif
}
