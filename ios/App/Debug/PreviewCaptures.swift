#if DEBUG
import Foundation

/// The made-up flower shop's captures, in the shapes the server sends.
extension PreviewServer {
    static let noraID = made(101), marketID = made(106), amaraID = made(107), millID = made(108)
    private static let friday = "### Before Friday\\n- Ask Hollis Farm about yellow tulips\\n- Send Amara two photos from last Easter"

    static var captures: [Answer] {
        let space = workspace.uuidString.lowercased(), page = value("-previewPage") ?? ""
        func capture(_ id: UUID, _ title: String, _ start: String, seconds: Int, words: String, people: [(String, String)] = [], more: String = "") -> String {
            let who = people.map { #"{"name":"\#($0.0)","email":"\#($0.1)","isOrganizer":false}"# }.joined(separator: ",")
            return #"{"id":"\#(id)","user_id":"\#(made(2))","workspace_id":"\#(space)","type":"meeting","title":"\#(title)","ai_summary":"\#(words)","duration_seconds":\#(seconds),"started_at":"\#(start)","recorded_at":"\#(start)","created_at":"\#(start)","updated_at":"\#(start)","participants":[\#(who)],"transcript":"[Me] Yellow ranunculus, twelve dollars a bunch."\#(more)}"#
        }
        func ended(_ time: String) -> String { #","ended_at":"\#(time)","batch_processed_at":"\#(time)""# }
        let nora = page == "PhCaps" ? "14 tables, an arch and a barn. The quote is written."
            : "Nora is getting married on June 12 in a barn. She wants an arch, 14 tables and simple bouquets in white and dusty blue. You told her $4,800."
        var rows = [
            #"{"id":"\#(noraID)","user_id":"\#(made(2))","workspace_id":"\#(space)","type":"meeting","title":"Nora, wedding flowers","ai_summary":"\#(nora)","duration_seconds":2280,"location":"Elm Street","started_at":"\#(at(16, 30, day: -1))","created_at":"\#(at(16, 30, day: -1))","updated_at":"\#(at(17, 10, day: -1))","ended_at":"\#(at(17, 8, day: -1))","batch_processed_at":"\#(at(17, 10, day: -1))","participants":[{"name":"Nora Whitfield","email":"nora@whitfield.example","isOrganizer":false}],"transcript":"[Nora] Could I see the ribbon first? I can’t tell from a photo.\n[You] I’ll order both ribbons so you can see them.\n[Nora] Perfect. I’m free Friday after two.\n[You] Friday at two is good. And no lilies, right?\n[Nora] No lilies. We have two cats and they eat everything.\n[You] Then I’d do white roses and eucalyptus along the back wall."}"#,
            capture(made(102), "A thought in the van", at(12, day: -1), seconds: 42, words: "You asked for peony prices. Joseph is on it.", more: ended(at(12, 1, day: -1))),
            capture(made(103), "Monday team meeting", at(9, day: -1), seconds: 1440, words: "Harbor Road opens at 10 on Sundays. Lena has Friday off.",
                    people: [("Lena Ortiz", "lena@fernhill.example"), ("Theo Park", "theo@fernhill.example")], more: ended(at(9, 24, day: -1))),
            capture(made(104), "Call with Tidewater Growers", at(15, day: -3), seconds: 960, words: "Tulips go up 8% in February. They hold your price to March.",
                    people: [("Tidewater Growers", "sales@tidewater.example")], more: ended(at(15, 16, day: -3))),
            capture(made(105), "Walk around Harbor Road", at(11, day: -3), seconds: 540, words: "4 repairs. You gave two to Theo.", more: ended(at(11, 9, day: -3))),
            capture(marketID, "Flower market", at(7, day: -3), seconds: 360, words: ""),
        ]
        let fresh = Date.now.addingTimeInterval(-800).formatted(.iso8601)
        if page.hasPrefix("PhCapWriting") || page == "PhCapOffline" {
            rows.append(capture(amaraID, "Amara, Easter at the hotel", fresh, seconds: 780, words: "", more: (page == "PhCapWriting" ? #","location":"Elm Street""# : #","user_notes":"\#(friday)""#)))
        }
        if page == "PhCapNoNotes" { rows.append(capture(millID, "Call with Mill Street Trims", at(15, day: -4), seconds: 240, words: "", more: #","ended_at":"\#(at(15, 4, day: -4))""#)) }
        let path = "/api/account/captures/\(noraID.uuidString.lowercased())"
        return projects + [
            Answer("GET", "/rest/v1/captures", "[\(rows.joined(separator: ","))]"),
            Answer("GET", "\(path)/audio", #"{"files":[{"id":"s1","state":"ready","duration_ms":2286000}]}"#),
            Answer("GET", "\(path)/actions", #"{"actions":[{"id":"\#(made(11))","title":"Order ribbon for Nora’s samples","confirmation":"confirmed","due_at":"\#(at(0))","all_day":true,"assignee_name":"You","status_category":"unstarted"},{"id":"\#(made(17))","title":"Hold June 12 on the calendar","confirmation":"confirmed","assignee_name":"Joseph","status_category":"completed"},{"id":"\#(made(18))","title":"Ask Tidewater about white peonies","confirmation":"confirmed","assignee_name":"Joseph","status_category":"completed"}]}"#),
            Answer("GET", "\(path)/decisions", #"{"decisions":[{"id":"x1","content":"No lilies, because of the cats","confirmation":"confirmed"},{"id":"x2","content":"The deposit is $1,200","confirmation":"confirmed"}]}"#),
        ]
    }

    static var capturesPages: [String: [AppRoute]] {
        let recorder = ["PhRecNotes", "PhRecAll", "PhRecMore", "PhRecAttach", "PhRecWhere", "PhRecDiscard", "PhRecWords", "PhRecQuiet", "PhRecWait", "PhRecLeft"]
        MainActor.assumeIsolated {
            let page = value("-previewPage") ?? ""
            guard page == "PhRecord" || recorder.contains(page) else { return }
            // The preview itself puts up the recorder for PhRecord alone.
            AppRouter.shared.cover = .recording
            if page != "PhRecQuiet" { iOSRecordingService.shared.liveNoteTitle = "Amara, Easter at the hotel" }
            if ["PhRecNotes", "PhRecAll"].contains(page) { iOSRecordingService.shared.liveUserNotes = friday.replacingOccurrences(of: "\\n", with: "\n") }
            if page == "PhRecAll" { RecordingWork.shared.preview(added: [.init(id: UUID(), name: "Photo", isPhoto: true, at: 560)]) }
        }
        let nora: [AppRoute] = [.captures(.capture(id: noraID))]
        var pages: [String: [AppRoute]] = ["PhCaps": [.captures(.list)], "PhCap": nora, "PhShare": nora, "PhCapMore": nora,
                                           "PhCapWords": [.captures(.said(id: noraID, quote: "I’ll order both ribbons so you can see them."))],
                                           "PhCapWriting": [.captures(.capture(id: amaraID))], "PhCapOffline": [.captures(.capture(id: amaraID))],
                                           "PhCapBroken": [.captures(.capture(id: marketID))], "PhCapOther": [.captures(.capture(id: marketID))], "PhCapNoNotes": [.captures(.capture(id: millID))]]
        recorder.forEach { pages[$0] = [] }
        return pages.merging(projectsPages) { a, _ in a }
    }
}

/// What is being said, for the recorder's pages: the simulator has no speech.
@MainActor func previewRecording() -> RecordingNow {
    let page = PreviewServer.value("-previewPage")
    if page == "PhRecQuiet" { return RecordingNow(clock: "0:03", lines: [], hearing: nil) }
    if page != "PhRecWords" { return RecordingNow(clock: "12:48", lines: [.init(id: 0, who: nil, at: "12:31", text: "and the front desk wants something small, maybe the same tulips")], hearing: nil) }
    let said = [("Amara", "11:02", "Twenty tables, and we’d like yellow and white."), ("You", "11:09", "Anything I should stay away from?"), ("Amara", "11:14", "Nothing with a strong scent. People are eating."),
                ("You", "12:20", "And the lobby?"), ("Amara", "12:31", "The front desk wants something small, maybe the same tulips.")]
    return RecordingNow(clock: "12:48", lines: said.enumerated().map { .init(id: $0.offset, who: $0.element.0, at: $0.element.1, text: $0.element.2) }, hearing: "And who picks up the")
}
#endif
