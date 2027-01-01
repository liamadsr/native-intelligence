import SwiftUI

/// How a talk starts.
struct TalkingPage: View {
    var body: some View {
        NIPage("Talking") {
            NIGroup {
                Button { AppRouter.shared.open(.settings(.side)) } label: { NIGroupRow(title: "Side button", value: "Starts a talk") }.buttonStyle(.niPress)
            }
        }
    }
}
