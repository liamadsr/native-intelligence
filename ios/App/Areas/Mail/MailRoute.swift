import SwiftUI

enum MailRoute: Hashable {
    case list
    /// A thread, by the mailbox's own id for it.
    case thread(id: String, account: String?)
    case compose(to: String?, name: String?)
    case later
}

struct MailPages: View {
    let route: MailRoute

    var body: some View {
        NIPage("Mail") { NIEmpty(title: "This page isn’t built yet.") }
    }
}
