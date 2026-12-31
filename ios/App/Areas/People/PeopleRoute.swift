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
        NIPage("Contacts") { NIEmpty(title: "This page isn’t built yet.") }
    }
}
