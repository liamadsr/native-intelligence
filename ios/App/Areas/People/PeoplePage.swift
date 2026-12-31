import SwiftUI

/// Everyone the person knows, and the places they work.
struct PeoplePage: View {
    enum Shown: Hashable { case people, companies }
    @State var shown: Shown
    @State private var lately: [CRMPerson] = []
    @State private var people: [CRMPerson]?
    @State private var total = 0
    @State private var companies: [CRMCompany]?
    @State private var moreCompanies = false
    @State private var problem: String?
    @State private var fetching = false

    private static let size = 100

    var body: some View {
        NIPage(shown == .people ? "Contacts" : "Companies",
               ask: NIAsk(placeholder: shown == .people ? "Who is it?" : "Ask about a company", context: "The person is on the \(shown == .people ? "Contacts" : "Companies") page."),
               refresh: { await load() }) {
            NIRoundButton(icon: "search", label: "Search") { AppRouter.shared.open(.search) }
        } content: {
            NISegments(options: [(.people, "People"), (.companies, "Companies")], selection: $shown)
            if shown == .people { peopleList } else { companyList }
        }
        .task(id: shown) { if shown == .people ? people == nil : companies == nil { await load() } }
    }

    @ViewBuilder private var peopleList: some View {
        if let people {
            if people.isEmpty { NIEmpty(title: "Nobody here yet", detail: "People you write to, meet and add come here.") }
            else {
                if !lately.isEmpty {
                    NIListHead("Talked to lately")
                    ForEach(lately) { row($0, trail: AppAPI.date($0.lastInteractionAt).map { PeopleWords.day($0) }) }
                }
                NIListHead("Everyone", count: total)
                LazyVStack(spacing: 0) {
                    let above = Set(lately.map(\.id))
                    ForEach(people.filter { !above.contains($0.id) }) { row($0, trail: nil) }
                    if people.count < total { more { await morePeople() } }
                }
            }
        } else { CRMFirstRead(problem: problem) { await load() } }
    }

    @ViewBuilder private var companyList: some View {
        if let companies {
            if companies.isEmpty { NIEmpty(title: "No companies yet", detail: "The places your people work come here.") }
            LazyVStack(spacing: 0) {
                ForEach(companies) { company in
                    Button { AppRouter.shared.open(.people(.company(id: company.id))) } label: {
                        NIRow(title: company.name ?? "No name", detail: detail(company), lead: { NIAvatar(name: PeopleWords.short(company.name ?? "?")) })
                    }
                    .buttonStyle(.niPress)
                }
                if moreCompanies { more { await moreOfCompanies() } }
            }
            .padding(.top, 8)
        } else { CRMFirstRead(problem: problem) { await load() } }
    }

    private func detail(_ company: CRMCompany) -> Text? {
        let count = company.contactCount ?? 0
        let words = [company.industry ?? company.domain, count == 0 ? nil : count == 1 ? "1 person" : "\(count) people"].compactMap { $0 }.filter { !$0.isEmpty }
        return words.isEmpty ? nil : Text(words.joined(separator: ", "))
    }

    private func row(_ person: CRMPerson, trail: String?) -> some View {
        Button { AppRouter.shared.open(.people(.person(id: person.id))) } label: {
            let line = person.company?.name ?? person.jobTitle ?? person.email ?? ""
            NIRow(title: person.name, detail: line.isEmpty || line == person.name ? nil : Text(line), lead: { NIAvatar(name: person.name) }) { if let trail { Text(trail) } }
        }
        .buttonStyle(.niPress)
    }

    private func more(_ next: @escaping () async -> Bool) -> some View {
        CRMMore(next: next)
    }

    // MARK: - Reading

    private func read(sort: String, _ direction: String, limit: Int, from offset: Int = 0) async throws -> CRMPeopleAnswer {
        try await AppAPI.call("GET", "/api/account/contacts", query: ["sort": sort, "direction": direction, "limit": "\(limit)", "offset": "\(offset)"])
    }

    private func load() async {
        do {
            if shown == .people {
                async let recent = read(sort: "last_interaction_at", "desc", limit: 3)
                async let all = read(sort: "full_name", "asc", limit: Self.size)
                let (first, everyone) = try await (recent, all)
                lately = first.contacts.filter { PeopleWords.isLately(AppAPI.date($0.lastInteractionAt)) }
                people = everyone.contacts
                total = everyone.total ?? everyone.contacts.count
            } else {
                let answer: CRMCompaniesAnswer = try await AppAPI.call("GET", "/api/account/companies", query: ["limit": "\(Self.size)", "offset": "0"])
                companies = answer.companies
                moreCompanies = answer.companies.count == Self.size
            }
            problem = nil
        } catch {
            problem = AppAPI.words(error)
            if (shown == .people ? people != nil : companies != nil), !(error is CancellationError) { Toasts.shared.show(AppAPI.words(error)) }
        }
    }

    private func morePeople() async -> Bool {
        guard !fetching, let have = people else { return true }
        fetching = true
        defer { fetching = false }
        guard let next = try? await read(sort: "full_name", "asc", limit: Self.size, from: have.count) else { return false }
        let known = Set(have.map(\.id))
        people = have + next.contacts.filter { !known.contains($0.id) }
        // The end, whatever the count said.
        total = next.contacts.isEmpty ? have.count : next.total ?? total
        return true
    }

    private func moreOfCompanies() async -> Bool {
        guard !fetching, let have = companies else { return true }
        fetching = true
        defer { fetching = false }
        guard let next: CRMCompaniesAnswer = try? await AppAPI.call("GET", "/api/account/companies", query: ["limit": "\(Self.size)", "offset": "\(have.count)"]) else { return false }
        let known = Set(have.map(\.id))
        companies = have + next.companies.filter { !known.contains($0.id) }
        moreCompanies = next.companies.count == Self.size
        return true
    }
}
