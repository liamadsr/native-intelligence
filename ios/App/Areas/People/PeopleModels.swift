import Contacts
import Foundation

struct CRMCompany: Decodable, Identifiable, Equatable {
    let id: String
    let name: String?
    let domain: String?
    let industry: String?
    let description: String?
    let contactCount: Int?
    let lastInteractionAt: String?
    let contacts: [CRMPerson]?
    let captures: [CRMPastCapture]?
}

struct CRMPastCapture: Decodable, Identifiable, Equatable {
    let id: String
    let title: String?
    let startedAt: String?
    let endedAt: String?
}

struct CRMPerson: Decodable, Identifiable, Equatable {
    struct Thread: Decodable, Identifiable, Equatable {
        let id: String
        let accountId: String?
        let providerThreadId: String?
        let subject: String?
        let lastMessageAt: String?
        let needsReply: Bool?
    }
    struct Todo: Decodable, Identifiable, Equatable {
        let id: String
        let title: String?
        let dueAt: String?
        let statusCategory: String?
    }

    let id: String
    let fullName: String?
    let email: String?
    let phone: String?
    let jobTitle: String?
    let notes: String?
    let lastInteractionAt: String?
    let company: CRMCompany?
    let captures: [CRMPastCapture]?
    let emailThreads: [Thread]?
    let actions: [Todo]?

    var name: String { [fullName, email, phone].compactMap { $0 }.first { !$0.isEmpty } ?? "No name" }

    /// "Buyer, The Alder Hotel"
    var line: String { [jobTitle, company?.name].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: ", ") }

    /// As a card other apps can keep.
    func card() throws -> URL {
        let card = CNMutableContact()
        let parts = name.split(separator: " ", maxSplits: 1).map(String.init)
        card.givenName = parts.first ?? ""
        card.familyName = parts.count > 1 ? parts[1] : ""
        card.jobTitle = jobTitle ?? ""
        card.organizationName = company?.name ?? ""
        if let email, !email.isEmpty { card.emailAddresses = [CNLabeledValue(label: CNLabelWork, value: email as NSString)] }
        if let phone, !phone.isEmpty { card.phoneNumbers = [CNLabeledValue(label: CNLabelPhoneNumberMain, value: CNPhoneNumber(stringValue: phone))] }
        let file = FileManager.default.temporaryDirectory.appendingPathComponent(name.replacingOccurrences(of: "/", with: "-") + ".vcf")
        try CNContactVCardSerialization.data(with: [card]).write(to: file, options: .atomic)
        return file
    }
}

struct CRMPersonAnswer: Decodable { let contact: CRMPerson }
struct CRMPeopleAnswer: Decodable { let contacts: [CRMPerson]; let total: Int? }
struct CRMCompanyAnswer: Decodable { let company: CRMCompany }
struct CRMCompaniesAnswer: Decodable { let companies: [CRMCompany] }

/// A deal someone is on, as their page lists it.
struct LinkedDeal: Decodable, Identifiable, Equatable {
    let id: String
    let name: String?
    let stage: String?
    let status: String?
    let value: Double?
    let currency: String?

    var title: String { [name ?? "Deal", value.map { DealMoney(amount: $0, currency: currency ?? "USD").words }].compactMap { $0 }.joined(separator: ", ") }

    @MainActor static func on(contact: String? = nil, company: String? = nil) async throws -> [LinkedDeal] {
        struct Answer: Decodable { let deals: [LinkedDeal] }
        let answer: Answer = try await AppAPI.call("GET", "/api/account/pipelines/deals", query: ["contact_id": contact, "company_id": company])
        return answer.deals
    }
}
