#if DEBUG
import Foundation

/// The made-up flower shop's projects, in the shapes the server sends.
extension PreviewServer {
    static var projects: [Answer] {
        let easter = made(201).uuidString.lowercased(), empty = made(204).uuidString.lowercased()
        func project(_ id: String, _ name: String, _ about: String, _ color: String, _ icon: String, more: String = "") -> String {
            #"{"id":"\#(id)","name":"\#(name)","description":"\#(about)","icon":"\#(icon)","color":"\#(color)","status":"active","is_archived":false,"created_at":"\#(at(9, day: -30))","updated_at":"\#(at(8))"\#(more)}"#
        }
        var rows = [project(easter, "Easter at The Alder", value("-previewPage") == "PhProjects" ? "20 tables, March 28" : "Brunch flowers for 20 tables, March 28", "#976200", "folder"),
                    project(made(202).uuidString.lowercased(), "June 12 wedding", "Nora Whitfield, $4,800", "#8A3DD4", "folder"),
                    project(made(203).uuidString.lowercased(), "Harbor Road repairs", "", "#0A7E3A", "folder", more: #","note_count":1,"progress":{"total_actions":4,"completed_actions":0,"canceled_actions":0}"#)]
        if value("-previewPage") == "PhProjectNew" { rows.append(project(empty, "Harbor Road window", "", "#087970", "folder")) }
        return [
            Answer("GET", "/api/account/projects/\(easter)", #"{"project":\#(rows[0])}"#),
            Answer("GET", "/api/account/projects", #"{"projects":[\#(rows.joined(separator: ","))]}"#),
            Answer("GET", "/api/account/actions?project_id=\(easter)*", #"{"actions":[{"id":"\#(made(19).uuidString.lowercased())","title":"Write Amara’s quote","confirmation":"confirmed","status_category":"started"},{"id":"\#(made(21).uuidString.lowercased())","title":"Ask who picks up the vases on Monday","confirmation":"confirmed","status_category":"unstarted","assignee_name":"You","due_at":"\#(at(0, day: 2))","all_day":true}]}"#),
            Answer("GET", "/api/account/captures?project_id=\(easter)*", #"{"captures":[{"id":"\#(amaraID)","title":"Amara, Easter at the hotel","summary":"20 tables in yellow and white. Something small for the front desk.","started_at":"\#(at(7))","participants":[{"name":"Amara Reyes"}]},{"id":"\#(marketID)","title":"Flower market","summary":"Yellow ranunculus, $12 a bunch.","started_at":"\#(at(7, day: -3))","participants":[]}]}"#),
            Answer("GET", "/api/account/documents?project_id=\(easter)*", #"{"documents":[{"id":"doc1","title":"Spring price list","updated_at":"\#(at(8))"}]}"#),
            Answer("GET", "/api/account/actions?project_id=*", #"{"actions":[]}"#),
            Answer("GET", "/api/account/captures?project_id=*", #"{"captures":[]}"#),
            Answer("GET", "/api/account/documents?project_id=*", #"{"documents":[]}"#),
        ]
    }

    static var projectsPages: [String: [AppRoute]] {
        let easter: [AppRoute] = [.projects(.project(id: made(201).uuidString.lowercased()))]
        return ["PhProjects": [.projects(.list)], "PhNewProject": [.projects(.list)], "PhProject": easter, "PhProjectMore": easter,
                "PhProjectNew": [.projects(.project(id: made(204).uuidString.lowercased()))]]
    }
}
#endif
