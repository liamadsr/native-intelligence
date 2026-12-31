import SwiftUI

enum DealsRoute: Hashable {
    case list
    case deal(id: String)
    case new
}

struct DealsPages: View {
    let route: DealsRoute

    var body: some View {
        switch route {
        case .list: DealsPage()
        case .new: DealsPage(adding: true)
        case .deal(let id): DealPage(id: id)
        }
    }
}
