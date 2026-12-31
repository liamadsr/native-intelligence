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
        switch route {
        case .list: DrivePage(shown: .recent)
        case .folders: DrivePage(shown: .folders)
        case .files: DrivePage(shown: .files)
        case .folder(let id, let name): FolderPage(id: id, name: name)
        case .document(let id): DocumentPage(id: id)
        case .spreadsheet(let id, let title): SpreadsheetPage(id: id, title: title)
        case .file(let id): FilePage(id: id)
        }
    }
}
