import SwiftUI

enum DriveRoute: Hashable {
    case list
    case folder(id: String, name: String)
    case folders
    case files
    case document(id: String)
    case spreadsheet(id: String, title: String)
    case file(id: String)
}

struct DrivePages: View {
    let route: DriveRoute

    var body: some View {
        NIPage("Drive") { NIEmpty(title: "This page isn’t built yet.") }
    }
}
