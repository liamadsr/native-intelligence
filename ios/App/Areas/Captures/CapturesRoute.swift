import SwiftUI

enum CapturesRoute: Hashable {
    /// All of them, from the menu.
    case list
    case capture(id: UUID)
    /// Its words.
    case words(id: UUID)
    /// Its words, at something that was said.
    case said(id: UUID, quote: String)
}

struct CapturesPages: View {
    let route: CapturesRoute

    var body: some View {
        switch route {
        case .list: CapturesHome()
        case .capture(let id): CapturePage(id: id)
        case .words(let id): WordsPage(id: id, quote: nil)
        case .said(let id, let quote): WordsPage(id: id, quote: quote)
        }
    }
}
