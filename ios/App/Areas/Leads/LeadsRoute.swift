import SwiftUI

enum LeadsRoute: Hashable {
    case list
    case booked
    case closed
    case lead(id: String)
    case new
}

struct LeadsPages: View {
    let route: LeadsRoute

    var body: some View {
        switch route {
        case .list: LeadsPage()
        case .booked: LeadsPage(shown: .booked)
        case .closed: LeadsPage(shown: .closed)
        case .new: LeadsPage(adding: true)
        case .lead(let id): LeadPage(id: id)
        }
    }
}
