import SwiftUI

/// A place people work: who is there, and what is going on with them.
struct CompanyPage: View {
    let id: String
    @State private var company: CRMCompany?
    @State private var deals: [LinkedDeal] = []
    @State private var problem: String?

    private var name: String { company?.name ?? "" }
    /// "The Alder Hotel" in a sentence.
    private var short: String { PeopleWords.short(name) }

    var body: some View {
        NIPage(leading: .back, ask: NIAsk(placeholder: company == nil ? "Ask" : "Ask about \(short)", context: company.map { _ in "The person is on the page of the company \(name) (company id \(id))." }),
               refresh: { await load() }) { EmptyView() } trailing: { EmptyView() } content: {
            if let company { content(company) } else { CRMFirstRead(problem: problem) { await load() } }
        }
        .task { await load() }
    }

    @ViewBuilder private func content(_ company: CRMCompany) -> some View {
        HStack(spacing: 16) {
            NIAvatar(name: name.isEmpty ? "?" : short, size: 60)
            VStack(alignment: .leading, spacing: 0) {
                CRMPageName(text: name.isEmpty ? "No name" : name)
                let line = [company.industry, company.domain].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: ", ")
                if !line.isEmpty { CRMQuietLine(text: line) }
            }
        }
        if let words = company.description, !words.isEmpty { CRMFactBox(text: words).padding(.top, 18) }
        if let people = company.contacts, !people.isEmpty {
            NIListHead("People")
            ForEach(people) { person in
                CRMOpenRow(title: person.name, detail: person.jobTitle.flatMap { $0.isEmpty ? nil : Text($0) }, route: .people(.person(id: person.id))) { NIAvatar(name: person.name) }
            }
        }
        let open = deals.filter { $0.status != "won" && $0.status != "lost" }, done = deals.filter { $0.status == "won" || $0.status == "lost" }
        if !open.isEmpty {
            NIListHead("Now")
            ForEach(open) { row($0) }
        }
        let captures = company.captures ?? []
        if !done.isEmpty || !captures.isEmpty {
            NIListHead("Before")
            ForEach(captures) { capture in
                CRMOpenRow(title: capture.title ?? "Meeting", detail: PeopleWords.length(AppAPI.date(capture.startedAt), AppAPI.date(capture.endedAt)).map(Text.init),
                        trail: AppAPI.date(capture.startedAt).map { PeopleWords.day($0) } ?? "", route: UUID(uuidString: capture.id).map { .captures(.capture(id: $0)) }) {
                    NIIcon("audio-lines", size: 21).foregroundStyle(NI.Ink.indigo)
                }
            }
            ForEach(done) { row($0) }
        }
    }

    private func row(_ deal: LinkedDeal) -> some View {
        CRMOpenRow(title: deal.title, detail: deal.stage.map(Text.init), route: .deals(.deal(id: deal.id))) { NIIcon("handshake", size: 21).foregroundStyle(NI.Ink.amber) }
    }

    private func load() async {
        do {
            let answer: CRMCompanyAnswer = try await AppAPI.call("GET", "/api/account/companies/\(AppAPI.segment(id))")
            company = answer.company
            problem = nil
            if let found = try? await LinkedDeal.on(company: id) { deals = found }
        } catch {
            problem = AppAPI.words(error)
            if company != nil, !(error is CancellationError) { Toasts.shared.show(AppAPI.words(error)) }
        }
    }
}
