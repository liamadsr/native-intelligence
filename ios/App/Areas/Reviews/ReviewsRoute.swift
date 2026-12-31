import SwiftUI

enum ReviewsRoute: Hashable {
    case list
    case change(repo: String, number: Int)
}

struct ReviewsPages: View {
    let route: ReviewsRoute

    var body: some View {
        NIPage("Reviews") { NIEmpty(title: "This page isn’t built yet.") }
    }
}
