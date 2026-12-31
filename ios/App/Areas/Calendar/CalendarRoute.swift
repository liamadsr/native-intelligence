import SwiftUI

enum CalendarRoute: Hashable {
    /// A day; today when it is nil.
    case day(Date?)
    case month
    case event(id: String, on: Date)
    case new(on: Date?)
}

struct CalendarPages: View {
    let route: CalendarRoute

    var body: some View {
        switch route {
        case .day(let date): CalendarDayPage(date: date)
        case .month: CalendarMonthPage()
        case .event(let id, let date): CalendarEventPage(id: id, day: date)
        case .new(let date): CalendarDayPage(date: date, adding: true)
        }
    }
}
