import Foundation

/// What can be said about the card on the screen during a talk. A press says the same words.
enum CardTalk {
    /// Two things at most: under one card they are its likely next steps.
    static func hints(for record: RecordCard) -> [String] {
        switch record.kind {
        case .person: ["What’s the latest?", "Write to them"]
        case .company: ["What’s open with them?", "Who do I know there?"]
        case .deal: ["What’s next?", "Move it along"]
        case .todo: ["Mark it done", "Move it to tomorrow"]
        case .meeting: ["What’s it about?", "Move it"]
        case .recording: ["What did we decide?", "What came of it?"]
        case .project: ["What’s next?", "What’s late?"]
        case .document: ["Read it to me", "Change something"]
        case .spreadsheet: ["What stands out?", "Change something"]
        case .file: ["What does it say?"]
        case .message: ["Write back"]
        case .agent: ["How far is it?", "What did it do today?"]
        case .change: ["What changed?"]
        case .website: ["What do people look at?", "Where do they come from?"]
        case .outreach: ["Who answered?"]
        case .search: ["Why is that?", "How do I get higher?"]
        case .email: ["Read it to me"]
        }
    }

    /// Under several, by name: "Open Ruth’s", "Start with Victor".
    static func hints(for list: ListCard) -> [String] {
        let rows = list.rows.filter { !$0.title.isEmpty && $0.title.count <= 32 }
        guard rows.count > 1 else { return [] }
        func said(_ row: ListCard.Row) -> String {
            guard row.kind == .person, let first = row.title.split(separator: " ").first.map(String.init),
                  rows.filter({ $0.title.split(separator: " ").first.map(String.init) == first }).count == 1 else { return row.title }
            return first
        }
        return ["Open \(said(rows[0]))\(rows[0].kind == .person ? "’s" : "")", "Start with \(said(rows[1]))"]
    }
}
