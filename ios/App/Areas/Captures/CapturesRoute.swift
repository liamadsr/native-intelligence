import SwiftUI

enum CapturesRoute: Hashable {
    case capture(id: UUID)
    /// Its words.
    case words(id: UUID)
}

struct CapturesPages: View {
    let route: CapturesRoute

    var body: some View {
        NIPage("Captures") { NIEmpty(title: "This page isn’t built yet.") }
    }
}
