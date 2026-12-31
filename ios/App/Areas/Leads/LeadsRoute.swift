import SwiftUI

enum LeadsRoute: Hashable {
    case list
    case lead(id: String)
    case new
}

struct LeadsPages: View {
    let route: LeadsRoute

    var body: some View {
        NIPage("Leads") { NIEmpty(title: "This page isn’t built yet.") }
    }
}
