import SwiftUI

enum GrowRoute: Hashable {
    case website
    case outreach
    case list(id: String)
    case newOutreach
    case seo
    case keyword(tracker: String, id: String)
}

struct GrowPages: View {
    let route: GrowRoute

    var body: some View {
        NIPage("Website") { NIEmpty(title: "This page isn’t built yet.") }
    }
}
