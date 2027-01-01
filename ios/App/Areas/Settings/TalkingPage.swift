import SwiftUI

/// How a talk starts, and the language speech is written down in.
struct TalkingPage: View {
    @AppStorage("selectedLanguage") private var language = "en"

    var body: some View {
        NIPage("Talking and recording") {
            NIListHead("When you talk").firstOnPage()
            SettingRow(title: "Side button") { AppRouter.shared.open(.settings(.side)) }
            NIListHead("When you record")
            SettingRow(title: "Writing down speech", value: SpokenLanguage.name(language)) { AppRouter.shared.open(.settings(.speech)) }
        }
    }
}
