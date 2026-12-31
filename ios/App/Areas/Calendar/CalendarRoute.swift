import SwiftUI

enum CalendarRoute: Hashable {
    case day(Date?)
    case month
    case event(id: String, on: Date)
    case new(on: Date?)
}

struct CalendarPages: View {
    let route: CalendarRoute

    var body: some View {
        NIPage("Calendar") { NIEmpty(title: "This page isn’t built yet.") }
    }
}
