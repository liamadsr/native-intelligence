#if DEBUG
import Foundation

extension PreviewServer {
    static let dealsPages: [String: [AppRoute]] = [
        "PhDeals": [.deals(.list)], "PhNewDeal": [.deals(.list)], "PhDeal": [.deals(.deal(id: "june"))], "PhDealMore": [.deals(.deal(id: "june"))],
    ]

    static let deals: [Answer] = {
        func row(_ id: String, _ title: String, _ stage: String, _ worth: Int, _ who: String, _ more: String = "") -> String {
            #"{"id":"\#(id)","table_id":"p1","title":"\#(title)","custom_fields":{"stage":"\#(stage)","value":{"amount":\#(worth),"currency":"USD"},"contacts":["\#(who)"]\#(more)},"position":\#(["june": 1, "gala": 3, "office": 2, "grad": 1, "window": 1][id] ?? 0),"closed_at":\#(stage == "Paid" ? "\"\(at(0, 1))\"" : "null")}"#
        }
        let june = row("june", "June 12 wedding", "Quote", 4800, "nora", #","expected_close":"\#(Date.now.addingTimeInterval(8 * 86_400).formatted(.iso8601.year().month().day()))","deposit":{"amount":1200,"currency":"USD"}"#)
        let labels = #""labels":{"amara":"Amara Reyes","dev":"Dev Chandra","nora":"Nora Whitfield","ruth":"Ruth Castellan","hannah":"Harbor & Pine","marcus":"Marcus Bell","bea":"Tilden Books"}"#
        let rows = [row("easter", "Easter at The Alder Hotel", "Asked", 3000, "amara"), row("grad", "Graduation tables", "Asked", 2400, "dev"), june, row("office", "Office flowers, monthly", "Quote", 380, "ruth"),
                    row("gala", "Spring gala", "Quote", 6820, "hannah"), row("lark", "Larkspur, weekly tables", "Yes, not paid", 4560, "marcus"), row("window", "February window", "Yes, not paid", 1940, "bea"), row("won", "Holiday wreaths", "Paid", 6480, "marcus")]
        return [
            Answer("GET", "/api/account/pipelines", """
            {"default_id":"p1","pipelines":[{"id":"p1","name":"Sales","is_default":true,"visibility":"workspace","stages":[{"name":"Asked","kind":"open","position":0},{"name":"Quote","kind":"open","position":1},{"name":"Yes, not paid","kind":"open","position":2},{"name":"Paid","kind":"won","position":3},{"name":"They said no","kind":"lost","position":4}]}]}
            """),
            Answer("GET", "/api/account/tables/p1", """
            {"table":{"id":"p1","name":"Sales","record_kind":"deal","version":12,"can_edit":true,"columns":[{"id":"1","key":"stage","label":"Stage","field_type":"select","position":0},{"id":"2","key":"value","label":"Value","field_type":"currency","config":{"currency":"USD"},"position":1},{"id":"3","key":"contacts","label":"Contacts","field_type":"relation","position":2},{"id":"4","key":"expected_close","label":"Expected close","field_type":"date","position":3},{"id":"5","key":"deposit","label":"Deposit","field_type":"currency","config":{"currency":"USD"},"position":4}]}}
            """),
            Answer("GET", "/api/account/tables/p1/rows", "{\"rows\":[\(rows.joined(separator: ","))],\"has_more\":false,\(labels)}"),
            Answer("GET", "/api/account/tables/p1/rows?ids=june", "{\"rows\":[\(june)],\"has_more\":false,\(labels)}"),
            Answer("GET", "/api/account/table-rows/june", #"{"id":"june","title":"June 12 wedding","table_id":"p1","kind":"pipeline"}"#),
            Answer("POST", "/api/account/views/query", #"{"data":[{"id":"00000000-0000-4000-8000-0000000000a1","title":"Order ribbon for the samples","due_at":"\#(at(17))","assignee":{"id":"m1","display_name":"Alex Rivera"}}],"total":1}"#),
            Answer("GET", "/api/account/entities/data_row/june/references", #"{"references":[{"type":"document","id":"plan","label":"Nora, flower plan","relations":["mentions"]}],"count":1}"#),
            Answer("GET", "/api/account/attachments", #"{"attachments":[]}"#),
        ]
    }()
}
#endif
