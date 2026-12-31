import SwiftUI

enum ReviewsRoute: Hashable {
    case list
    case change(repo: String, number: Int)
}

struct ReviewsPages: View {
    let route: ReviewsRoute

    var body: some View {
        switch route {
        case .list: ReviewsPage()
        case .change(let repo, let number): ChangePage(repo: repo, number: number)
        }
    }
}
