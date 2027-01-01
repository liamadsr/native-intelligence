#if DEBUG
import Foundation

extension PreviewServer {
    static let leadsPages: [String: [AppRoute]] = [
        "PhLeads": [.leads(.list)], "PhLeadsNone": [.leads(.list)], "PhLeadsBooked": [.leads(.booked)], "PhLeadsClosed": [.leads(.closed)],
        "PhLead": [.leads(.lead(id: "victor"))], "PhLeadMore": [.leads(.lead(id: "victor"))], "PhNewLead": [.leads(.list)],
        // Not in the design: a reply from the person's own phone, and one that is being written.
        "PhLeadCopy": [.leads(.lead(id: "ruth"))], "PhLeadWriting": [.leads(.lead(id: "jonas"))],
    ]

    static let leads: [Answer] = {
        func row(_ id: String, _ name: String, _ source: String, _ request: String, _ group: String, _ more: String) -> String {
            #"{"id":"\#(id)","full_name":"\#(name)","avatar_url":null,"source":"\#(source)","later_sources":[],"request":"\#(request)","group":"\#(group)",\#(more)}"#
        }
        let ago = { (minutes: Double) in Date.now.addingTimeInterval(-minutes * 60).formatted(.iso8601) }
        let stages = #"[{"name":"Asked","kind":"open"},{"name":"Quote","kind":"open"},{"name":"Yes, not paid","kind":"open"},{"name":"Paid","kind":"won"},{"name":"They said no","kind":"lost"}]"#
        func contact(_ id: String, _ name: String, _ phone: String) -> Answer {
            Answer("GET", "/api/account/contacts/\(id)", #"{"contact":{"id":"\#(id)","full_name":"\#(name)","email":null,"phone":"\#(phone)","company":null,"captures":[],"email_threads":[],"actions":[]}}"#)
        }
        return [
            Answer("GET", "/api/account/leads", value("-previewPage") == "PhLeadsNone" ? #"{"nudge_minutes":60,"leads":[],"not_set_up":true}"# : "{\"nudge_minutes\":60,\"leads\":[" + [
                row("victor", "Victor Hale", "phone", "12 tables for Friday, and you stop at 8", "yours", #""waiting_since":"\#(ago(12 * 60 + 5))","last_contact_at":"\#(at(19, 40, day: -1))""#),
                row("ruth", "Ruth Castellan", "form", "Weekly flowers for a dentist’s office", "yours", #""waiting_since":"\#(ago(40))","last_contact_at":"\#(ago(40))""#),
                row("jonas", "Jonas Lindqvist", "email", "Quoted $480 for a birthday", "theirs", #""next_followup_at":"\#(at(9, day: 1))""#),
                row("wes", "Wes Tanner", "manual", "You met at the street fair. Has your price list.", "theirs", #""next_followup_at":null"#),
                row("marcus", "Marcus Bell", "phone", "Weekly tables at Larkspur", "booked", #""booked_for":"\#(at(7, day: 1))""#),
                row("nora", "Nora Whitfield", "email", "Wedding on June 12", "booked", #""booked_for":"\#(at(14, day: 1))""#),
                row("dev", "Dev Chandra", "form", "Graduation tables", "booked", #""booked_for":"\#(at(10, day: 6))""#),
                row("bea", "Bea Tilden", "manual", "Flowers for the February window", "booked", #""booked_for":"\#(at(10, day: 33))""#),
                row("oscar", "Oscar Whitlock-Montgomery the Third", "phone", "Wanted lilies for the same day", "closed", #""last_contact_at":"\#(at(10, day: -3))""#),
                row("lin", "Lin Park", "text", "Out of the delivery area", "closed", #""last_contact_at":"\#(at(10, day: -9))""#),
            ].joined(separator: ",") + "]}"),
            Answer("GET", "/api/account/leads/victor", """
            {"lead":{"source":"phone","later_sources":[],"request":"He wants flowers for 12 tables on Friday. You told Joseph to stop at 8 for one day.","group":"yours","waiting_since":"\(ago(725))","last_contact_at":"\(at(19, 40, day: -1))","last_source":"phone","answered_at":null,"can_text":true,"can_text_note":null,"phone":"(845) 555-0163","writing":false,"failed":null,"mine":true,
            "reply":{"kind":"text","draft_id":null,"text":"Hi Victor, it’s Alex from Fernhill Flower Shop. For Friday we can do 8 tables, $640 with delivery. Would that work, or would you like a hand finding someone for the other 4?","to":"(845) 555-0163","cc":null,"stale":false,"maybe_sent":false,"needs_input":false},
            "can_email":false,"booking":null,"quote":null,"maybe_same_as":null,"deal":null,"stages":\(stages),"nudge_minutes":60}}
            """),
            contact("victor", "Victor Hale", "(845) 555-0163"),
            Answer("GET", "/api/account/leads/ruth", """
            {"lead":{"source":"form","later_sources":[],"request":"Weekly flowers for a dentist’s office","group":"yours","last_contact_at":"\(ago(40))","last_source":"form","answered_at":null,"can_text":false,"phone":"(845) 555-0171","writing":false,"failed":"no_number","mine":true,
            "reply":{"kind":"copy","draft_id":null,"text":"Hi Ruth, thanks for writing. A weekly arrangement for the front desk is $95.","to":"(845) 555-0171","cc":null,"stale":true,"maybe_sent":false,"needs_input":false},
            "can_email":false,"booking":null,"quote":"3 items, $310","maybe_same_as":{"id":"r2","name":"Ruth C.","evidence":["The same number"]},"deal":{"id":"office","pipeline_id":"p1","name":"Office flowers, monthly","stage":"Quote","status":"open","value":380,"currency":"USD","closed_at":null},"stages":\(stages),"nudge_minutes":60}}
            """),
            contact("ruth", "Ruth Castellan", "(845) 555-0171"),
            Answer("GET", "/api/account/leads/jonas", #"{"lead":{"source":"email","later_sources":[],"request":"Flowers for a birthday","group":"yours","last_contact_at":"\#(ago(3))","last_source":"email","answered_at":null,"phone":null,"writing":true,"failed":null,"mine":true,"reply":null,"stages":\#(stages)}}"#),
            contact("jonas", "Jonas Lindqvist", ""),
        ]
    }()
}
#endif
