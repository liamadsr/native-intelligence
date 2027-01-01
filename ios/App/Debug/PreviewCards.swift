#if DEBUG
import Foundation

/// The cards in the chat, over the made-up flower shop. `PhCards` has them all; each group has a page of its own.
extension PreviewServer {
    static let cards: [Answer] = {
        guard value("-previewPage")?.hasPrefix("PhCard") == true else { return [] }
        return [
            Answer("GET", "/api/account/team-chat/messages/m1", #"{"message":{"id":"m1","channel_id":"\#(TeamChatFixture.toTheo)","author_kind":"member","author_member_id":"\#(TeamChatFixture.theo)","body":"Do you want the big van?","mentions":[],"mentions_agent":false,"attachments":[],"kind":"message","created_at":"\#(at(8, 16))"},"root":null}"#),
        ]
    }()

    static func cardLines(_ page: String) -> [(AgentMessageRole, [ChatPiece])] {
        func one(_ kind: RecordKind, _ id: String, _ title: String, start: String? = nil, parent: String? = nil) -> ChatPiece {
            .card(.record(RecordCard(kind: kind, id: id, title: title, start: start, parent: parent)))
        }
        func row(_ kind: RecordKind, _ id: String, _ title: String, _ detail: String? = nil) -> ListCard.Row { .init(id: id, title: title, detail: detail, kind: kind) }
        let lead = one(.person, "victor", "Victor Hale"), contact = one(.person, "nora", "Nora Whitfield"), company = one(.company, "alder", "The Alder Hotel"), deal = one(.deal, "june", "")
        let todo = one(.todo, made(11).uuidString.lowercased(), "Order ribbon for Nora’s samples"), meeting = one(.meeting, "ev1", "Amara Reyes, The Alder Hotel", start: at(10)), vases = one(.meeting, "ev7", "Pick up vases", start: at(11, day: 1))
        let recording = one(.recording, noraID.uuidString.lowercased(), "Nora, wedding flowers"), project = one(.project, made(201).uuidString.lowercased(), "Easter at The Alder")
        let document = one(.document, "plan", "Nora, flower plan"), sheet = one(.spreadsheet, "prices", "Spring price list"), file = one(.file, "lease", "Elm Street lease 2027.pdf")
        let message = one(.message, "m1", ""), agent = one(.agent, "00000000-0000-4000-8000-0000000000a1", "The website agent")
        let change = one(.change, "c1", ""), website = one(.website, "", ""), outreach = one(.outreach, "q1", "Restaurants near Elm Street"), search = one(.search, "k3", "", parent: "r1")
        let leads = ChatPiece.card(.list(ListCard(title: "", rows: [row(.person, "ruth", "Ruth Castellan"), row(.person, "victor", "Victor Hale")], count: 2)))
        let todos = ChatPiece.card(.list(ListCard(title: "Yours", rows: [11, 12, 13, 14].map { row(.todo, made($0).uuidString.lowercased(), MyTodos.shared.todo(made($0))?.title ?? "To-do") }, count: 4)))
        let mixed = ChatPiece.card(.list(ListCard(title: "", rows: [row(.company, "harbor", "Harbor & Pine"), row(.person, "hannah", "Hannah Cole"), row(.email, "t4", "Invoice 1042"), row(.deal, "gala", "Spring gala"),
                                                                      row(.file, "lease", "Invoice 1042.pdf")], count: 5)))
        func said(_ asked: String, _ words: String, _ pieces: [ChatPiece]) -> [(AgentMessageRole, [ChatPiece])] { [(.user, [.text(asked)]), (.assistant, [.text(words)] + pieces)] }
        switch page {
        case "PhCardLead": return said("Anything new from Victor?", "He wants 12 tables for Friday.", [lead])
        case "PhCardWho": return said("Who are they?", "Nora, and the hotel.", [contact, .text("And the hotel."), company])
        case "PhCardDeal": return said("Where’s June?", "The quote is written.", [deal])
        case "PhCardTodo": return said("What about the ribbon?", "It’s for today.", [todo])
        case "PhCardMeet": return said("When’s Amara?", "At ten, in the shop.", [meeting, .text("And yesterday with Nora."), recording])
        case "PhCardDocs": return said("Show me the papers", "Here they are.", [document, .text("The prices."), sheet, .text("The lease."), file])
        case "PhCardWork": return said("What’s going on?", "Easter first.", [project, .text("Theo asked this."), message, .text("This one is at work."), agent, .text("This waits for you."), change])
        case "PhCardGrow": return said("How are we doing?", "This is the website.", [website, .text("The emails."), outreach, .text("And Google."), search])
        case "PhCardMany": return said("Who’s waiting on me?", "Ruth for 40 minutes, and Victor since last night.", [leads]) + said("What’s on my list?", "Four things are yours. Two are for today.", [todos])
        case "PhCardMix": return said("Show me everything on Harbor & Pine", "Five things. The invoice is the one to settle.", [mixed])
        case "PhCardTalk": return said("Anything new from Victor?", "Victor wants 12 tables for Friday, and you stop at 8. Should I offer 8?", [lead])
        case "PhCardTalkMany": return said("Who else is waiting?", "Ruth, for 40 minutes. It’s $380 a month.", [leads])
        default:
            // `PhCard3` is the third of them alone.
            let all = [lead, contact, company, deal, todo, meeting, recording, project, document, sheet, file, message, agent, change, website, outreach, search, leads, mixed, todos, vases]
            guard let n = Int(page.dropFirst("PhCard".count)), all.indices.contains(n - 1) else { return [(.assistant, all)] }
            return said("Show me", "Here it is.", [all[n - 1]])
        }
    }
}
#endif
