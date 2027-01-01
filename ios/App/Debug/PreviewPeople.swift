#if DEBUG
import Foundation

extension PreviewServer {
    static let peoplePages: [String: [AppRoute]] = [
        "PhPeople": [.people(.list)], "PhPerson": [.people(.person(id: "nora"))], "PhPersonMore": [.people(.person(id: "nora"))],
        "PhCompanies": [.people(.companies)], "PhCoAH": [.people(.company(id: "alder"))],
    ]

    static let people: [Answer] = {
        func person(_ id: String, _ name: String, _ company: String, _ last: String? = nil) -> String {
            #"{"id":"\#(id)","full_name":"\#(name)","email":"\#(id)@example.com","phone":null,"job_title":null,"last_interaction_at":\#(last.map { "\"\($0)\"" } ?? "null"),"company":\#(company.isEmpty ? "null" : "{\"id\":\"c-\(id)\",\"name\":\"\(company)\",\"domain\":null}")}"#
        }
        let all = [person("amara", "Amara Reyes", "The Alder Hotel"), person("dev", "Dev Chandra", "Bright Acre"), person("hannah", "Hannah Cole", "Harbor & Pine"), person("lena", "Lena Ortiz", "Fernhill, drives"),
                   person("marcus", "Marcus Bell", "Larkspur Coffee", at(7, day: 0)), person("nora", "Nora Whitfield", "", at(8, day: 0)), person("priya", "Priya Shah", "Tidewater Growers"), person("ruth", "Ruth Castellan", "Castellan Dental"),
                   person("theo", "Theo Maximilian Bartholomew-Vandenberg", "Fernhill, weekends")]
        func company(_ id: String, _ name: String, _ industry: String, _ people: Int) -> String {
            #"{"id":"\#(id)","name":"\#(name)","domain":"\#(id).example","logo_url":null,"industry":"\#(industry)","contact_count":\#(people),"capture_count":0,"last_interaction_at":null}"#
        }
        return [
            Answer("GET", "/api/account/contacts?direction=desc&limit=3&offset=0&sort=last_interaction_at",
                   "{\"contacts\":[\(person("nora", "Nora Whitfield", "", at(0, 5))),\(person("marcus", "Marcus Bell", "Larkspur Coffee", at(0, 1))),\(person("victor", "Victor Hale", "", at(19, 40, day: -1)))],\"total\":214}"),
            Answer("GET", "/api/account/contacts?direction=asc*", "{\"contacts\":[\(all.joined(separator: ","))],\"total\":9}"),
            Answer("GET", "/api/account/contacts/nora", """
            {"contact":{"id":"nora","full_name":"Nora Whitfield","email":"nora@whitfield.example","phone":"(845) 555-0142","job_title":"Getting married June 12","notes":"Nora comes by on Friday at 2 to see both ribbons. No lilies, because of the cats. The quote hasn’t gone out yet.","company":null,
            "captures":[{"id":"00000000-0000-4000-8000-0000000000c1","title":"Wedding flowers, Elm Street","started_at":"\(at(10, day: -3))","ended_at":"\(at(10, 38, day: -3))","status":"completed"}],
            "email_threads":[{"id":"t0","account_id":"a1","provider":"google","provider_thread_id":"tn0","subject":"A friend told me about you","last_message_at":"\(at(9, day: -8))","needs_reply":false}],"actions":[]}}
            """),
            Answer("GET", "/api/account/pipelines/deals?contact_id=nora", #"{"deals":[{"id":"june","name":"June 12 wedding","pipeline_id":"p1","pipeline":"Sales","stage":"Quote","status":"open","value":4800,"currency":"USD"}]}"#),
            Answer("GET", "/api/account/companies", "{\"companies\":[\([company("alder", "The Alder Hotel", "Hotels", 1), company("harbor", "Harbor & Pine", "Restaurants", 2), company("larkspur", "Larkspur Coffee", "Coffee shops", 1), company("tidewater", "Tidewater Growers", "Flower growers", 3), company("tilden", "Tilden Books", "", 0)].joined(separator: ","))]}"),
            Answer("GET", "/api/account/companies/alder", """
            {"company":{"id":"alder","name":"The Alder Hotel","domain":null,"industry":"Hotels","description":"Hotel on Alder Street, 90 rooms. You’ve done two dinners and last Easter.","contacts":[{"id":"amara","full_name":"Amara Reyes","email":"amara@example.com","job_title":null}],"captures":[]}}
            """),
            Answer("GET", "/api/account/pipelines/deals?company_id=alder", #"{"deals":[{"id":"easter","name":"Easter at The Alder Hotel","stage":"Asked","status":"open","value":3000,"currency":"USD"}]}"#),
        ]
    }()
}
#endif
