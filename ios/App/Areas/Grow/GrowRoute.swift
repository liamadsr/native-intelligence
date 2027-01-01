import SwiftUI

enum GrowRoute: Hashable {
    case website
    /// A page of the website, as it is now.
    case sitePage(url: String, title: String)
    /// A change to the website that waits for a yes.
    case siteChange
    case outreach
    /// One round of emails: everyone it goes to.
    case list(id: String)
    /// A list of people that nobody has written to yet.
    case people(id: String, name: String)
    case newOutreach
    case seo
    case keyword(tracker: String, id: String)
    /// Something the website check found.
    case seoIssue(audit: String, type: String)
}

struct GrowPages: View {
    let route: GrowRoute

    var body: some View {
        switch route {
        case .website: WebsitePage()
        case .sitePage(let url, let title): SiteLookPage(url: url, title: title)
        case .siteChange: SiteChangePage()
        case .outreach: OutreachPage()
        case .newOutreach: OutreachPage(adding: true)
        case .list(let id): OutreachListPage(id: id)
        case .people(let id, let name): PeopleToWritePage(id: id, name: name)
        case .seo: SeoPage()
        case .keyword(let tracker, let id): SeoKeywordPage(tracker: tracker, id: id)
        case .seoIssue(let audit, let type): SeoIssuePage(audit: audit, type: type)
        }
    }
}
