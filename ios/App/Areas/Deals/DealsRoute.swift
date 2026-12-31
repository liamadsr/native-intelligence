import SwiftUI

enum DealsRoute: Hashable {
    case list
    case deal(id: String)
    case new
}

struct DealsPages: View {
    let route: DealsRoute

    var body: some View {
        NIPage("Deals") { NIEmpty(title: "This page isn’t built yet.") }
    }
}
