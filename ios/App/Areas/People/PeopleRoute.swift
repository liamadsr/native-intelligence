import SwiftUI

enum PeopleRoute: Hashable {
    case list
    case person(id: String)
    case companies
    case company(id: String)
}

struct PeoplePages: View {
    let route: PeopleRoute

    var body: some View {
        switch route {
        case .list: PeoplePage(shown: .people)
        case .companies: PeoplePage(shown: .companies)
        case .person(let id): PersonPage(id: id)
        case .company(let id): CompanyPage(id: id)
        }
    }
}
