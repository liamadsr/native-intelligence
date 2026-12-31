import SwiftUI

enum MailRoute: Hashable {
    case list
    /// An email, by its thread. `account` where it is known: the same thread can be in two mailboxes.
    case thread(id: String, account: String?)
    /// Writing one, to nobody yet or to a person.
    case compose(to: String?, name: String?)
    /// The emails put off until later.
    case later
}

struct MailPages: View {
    let route: MailRoute

    var body: some View {
        switch route {
        case .list: MailListPage()
        case .thread(let id, let account): MailThreadPage(id: id, account: account)
        case .compose(let to, let name): MailComposePage(to: to, name: name)
        case .later: MailLaterPage()
        }
    }
}
