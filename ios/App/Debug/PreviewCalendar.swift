#if DEBUG
import CoreLocation
import MapKit

extension PreviewServer {
    static var calendarPages: [String: [AppRoute]] {
        let today = Calendar.current.startOfDay(for: .now)
        let day = AppRoute.calendar(.day(nil)), amara = AppRoute.calendar(.event(id: "ev1", on: today))
        return ["PhCal": [day], "PhNewEvent": [day], "PhMonth": [day, .calendar(.month)], "PhEvAmara": [day, amara], "PhMap": [day, amara], "PhNewTime": [day, amara], "PhEvMore": [day, amara]]
    }

    static var calendar: [Answer] {
        func event(_ id: String, _ title: String, _ start: String, _ end: String, _ more: String = "") -> String {
            "{\"id\":\"\(id)\",\"title\":\"\(title)\",\"start\":\"\(start)\",\"end\":\"\(end)\",\"accountId\":\"g1\",\"accountEmail\":\"alex@fernhill.example\",\"calendarId\":\"primary\",\"provider\":\"google\"\(more)}"
        }
        func bare(_ day: Int) -> String { String(at(12, 0, day: day).prefix(10)) }
        let events = [
            event("ev1", "Amara Reyes, The Alder Hotel", at(10), at(11), """
            ,"location":"Elm Street shop","description":"It’s about Easter brunch. Last year’s was 18 tables and $2,700. Amara liked the tulips.","htmlLink":"https://calendar.example/ev1","organizer":"alex@fernhill.example",
            "attendeeDetails":[{"email":"alex@fernhill.example","isOrganizer":true,"responseStatus":"accepted"},{"email":"amara@alder.example","name":"Amara Reyes","responseStatus":"accepted"}]
            """),
            event("ev2", "Harbor Road, repairs with Theo", at(13), at(14, 30), ",\"location\":\"Harbor Road\",\"accountColor\":\"#2c8a45\""),
            event("ev3", "First flowers to Ruth’s office", bare(6), bare(7), ",\"isAllDay\":true"),
            event("ev4", "Invoice 1042 is due", bare(10), bare(11), ",\"isAllDay\":true"),
            event("ev5", "The van policy ends", bare(15), bare(16), ",\"isAllDay\":true"),
            event("ev6", "Coffee with Marcus", at(9, 0, day: 3), at(10, 0, day: 3)),
            event("ev7", "Pick up vases", at(11, 0, day: 1), at(12, 0, day: 1)),
        ]
        return [
            Answer("GET", "/api/calendar/events?maxResults=500*", "{\"events\":[\((value("-previewPage") == "PhDaySheetEmpty" ? [] : events).joined(separator: ","))]}"),
            Answer("GET", "/api/account/contacts?limit=5&search=amara*", #"{"contacts":[{"id":"c5","full_name":"Amara Reyes","email":"amara@alder.example","job_title":"Runs events at the hotel","company":null}],"total":1}"#),
            Answer("GET", "/api/account/pipelines/deals?contact_id=c5", #"{"deals":[{"id":"deal1","name":"Easter at The Alder Hotel","status":"open","value":3000,"currency":"USD"}]}"#),
        ]
    }

    /// A point in a city, so the map has streets. Nothing is looked up for it.
    static var madeUpPlace: MKMapItem { MKMapItem(location: CLLocation(latitude: 43.6591, longitude: -70.2568), address: nil) }
}
#endif
