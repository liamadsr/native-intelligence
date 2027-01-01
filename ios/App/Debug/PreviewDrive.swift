#if DEBUG
import UIKit

extension PreviewServer {
    static let drivePages: [String: [AppRoute]] = [
        "PhDrive": [.drive(.list)], "PhFolders": [.drive(.folders)], "PhFilesAll": [.drive(.files)], "PhDoc": [.drive(.document(id: "plan"))],
        "PhSheet": [.drive(.spreadsheet(id: "prices", title: "Spring price list"))], "PhBarn": [.drive(.folder(id: "barn", name: "Barn"))], "PhLease": [.drive(.file(id: "lease"))],
        // Not in the design: a picture, a file with no preview, and a folder with a bit of everything.
        "PhFilePhoto": [.drive(.file(id: "photo0"))], "PhFileOther": [.drive(.file(id: "zip"))], "PhFolderMixed": [.drive(.folder(id: "weddings", name: "Weddings"))],
    ]

    static let drive: [Answer] = {
        let lease = #"{"id":"lease","file_name":"Elm Street lease 2027.pdf","file_size_bytes":2516582,"mime_type":"application/pdf","storage_path":"w/lease.pdf","created_at":"\#(at(9, day: -4))","user_id":"u1","parent":{"type":"drive","id":"lease","label":"Papers","folder":{"id":"papers","name":"Papers"}}}"#
        let photo = #"{"id":"photo0","file_name":"Barn 1.png","file_size_bytes":820000,"mime_type":"image/png","storage_path":"w/photo0","created_at":"\#(at(9, day: -3))","user_id":"u1","parent":{"type":"capture","id":"c1","label":"Wedding flowers, Elm Street"}}"#
        let zip = #"{"id":"zip","file_name":"Old website.zip","file_size_bytes":48200000,"mime_type":"application/zip","storage_path":"w/zip","created_at":"\#(at(9, day: -40))","user_id":"u1","parent":{"type":"project","id":"p","label":"New website"}}"#
        let plan = "June 12, a barn on Route 9. White and dusty blue. No lilies.\\n\\n## What we’re making\\n\\n- [ ] An arch, white roses and eucalyptus\\n- [ ] 14 tables, low bowls with candles\\n- [ ] 5 bouquets, tied with ribbon\\n\\n## Still open\\n\\nWho picks up the vases on Sunday. Nora will ask her brother."
        let sheets = #"{"spreadsheets":[{"id":"prices","title":"Spring price list","revision":4,"sheet_names":["Prices"],"created_at":"\#(at(9, day: -20))","updated_at":"\#(at(9, day: -2))"}]}"#
        let photos = (0..<14).map { #"{"type":"attachment","id":"photo\#($0)","title":"Barn \#($0 + 1).png","updated_at":"\#(at(9, day: -3))","filed_at":"\#(at(9, day: -3))","file":{"storage_path":"w/photo\#($0)","mime_type":"image/png","size":820000}}"# }
        return [
            Answer("GET", "/api/account/documents", #"{"documents":[{"id":"plan","title":"Nora, flower plan","content_preview":"June 12, a barn on Route 9. White and dusty blue. No lilies.\n\n## What we’re making\n\n- An arch, white roses\n- 14 tables, low bowls with candles\n- 5 bouquets, tied with ribbon","created_by_name":"Joseph","created_at":"\#(at(11, day: -1))","updated_at":"\#(at(11, day: -1))"},\#(value("-previewPage")?.hasPrefix("PhMade") == true ? valentine : ""){"id":"open","title":"How we open Harbor Road","created_by_name":"Lena Ortiz","created_at":"\#(at(9, day: -30))","updated_at":"\#(at(9, day: -2))"}]}"#),
            Answer("GET", "/api/account/documents/plan", #"{"document":{"id":"plan","title":"Nora, flower plan","content":"\#(plan)","revision":3,"created_by_name":"Joseph","created_at":"\#(at(11, day: -1))","updated_at":"\#(at(11, day: -1))","can_edit":true},"draft":null}"#),
            Answer("GET", "/api/account/spreadsheets", sheets),
            Answer("GET", "/api/account/spreadsheets/prices/export", "\u{FEFF}Flowers,Costs,Sells at\r\n\"Peonies, 10\",$28.50,$54\r\n\"White roses, 12\",$17.00,$48\r\n\"Tulips, 24\",$14.40,$36\r\n\"Ranunculus, 10\",$12.00,$32\r\nEucalyptus,$3.20,$9\r\n\"Arch, white\",$310,$900\r\n\"Table, low bowl\",$31,$85\r\n"),
            Answer("GET", "/api/account/files", "{\"files\":[\(photo),\(lease),\(zip)],\"next_offset\":null}"),
            Answer("GET", "/preview/files/lease", lease), Answer("GET", "/preview/files/photo0", photo), Answer("GET", "/preview/files/zip", zip),
            Answer("GET", "/api/account/folders", #"{"folders":[{"id":"barn","name":"Barn","parent_id":"weddings"},{"id":"papers","name":"Papers","parent_id":null},{"id":"prices-f","name":"Prices","parent_id":null},{"id":"weddings","name":"Weddings","parent_id":null}]}"#),
            Answer("GET", "/api/account/folders/barn", "{\"folder\":{\"id\":\"barn\",\"name\":\"Barn\"},\"items\":[\(photos.joined(separator: ","))]}"),
            Answer("GET", "/api/account/folders/weddings", #"{"folder":{"id":"weddings","name":"Weddings"},"items":[{"type":"document","id":"plan","title":"Nora, flower plan","updated_at":"\#(at(11, day: -1))","filed_at":""},{"type":"canvas","id":"cv","title":"Arch sketch","updated_at":"\#(at(11, day: -1))","filed_at":""}]}"#),
        ]
    }()

    /// Drawn on the spot, in place of the storage.
    static func driveFile(_ path: String, named name: String) throws -> URL {
        let file = FileManager.default.temporaryDirectory.appendingPathComponent(name)
        let bounds = CGRect(x: 0, y: 0, width: 612, height: 792)
        if path.hasSuffix(".pdf") {
            let words: (String, CGFloat, CGFloat) -> Void = { text, size, y in (text as NSString).draw(in: CGRect(x: 60, y: y, width: 492, height: 200), withAttributes: [.font: UIFont.systemFont(ofSize: size)]) }
            try UIGraphicsPDFRenderer(bounds: bounds).writePDF(to: file) { pdf in
                for page in 1...14 {
                    pdf.beginPage()
                    words(page == 1 ? "Lease, Elm Street" : "Page \(page)", 24, 60)
                    if page == 1 { words("1. Rent\n\nThe rent goes up 3% in March.\n\n2. Leaving early\n\nEither side can end this with 90 days’ notice.", 15, 120) }
                }
            }
        } else if path.hasPrefix("w/photo") {
            let number = CGFloat(Int(path.dropFirst(7)) ?? 0)
            let image = UIGraphicsImageRenderer(size: CGSize(width: 600, height: 450)).image { context in
                UIColor(hue: number / 14, saturation: 0.35, brightness: 0.75, alpha: 1).setFill()
                context.fill(CGRect(x: 0, y: 0, width: 600, height: 450))
                UIColor.white.setFill()
                context.cgContext.fillEllipse(in: CGRect(x: 200, y: 125, width: 200, height: 200))
            }
            try image.pngData()?.write(to: file)
        } else { try Data("PK".utf8).write(to: file) }
        return file
    }
}
#endif
