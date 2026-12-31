import SwiftUI

/// Everything written, made and uploaded: what changed lately, by folder, or every file.
struct DrivePage: View {
    enum Shown: Hashable { case recent, folders, files }
    @State var shown: Shown
    @State private var recent: [Item]?
    @State private var folders: [DriveFolder]?
    @State private var files: [DriveFile]?
    @State private var nextFiles: Int?
    @State private var problem: String?
    @State private var fetching = false

    struct Item: Identifiable {
        let id: String, title: String, detail: String, kind: DriveKind, at: Date, route: AppRoute
    }

    var body: some View {
        NIPage("Drive", ask: NIAsk(placeholder: "What are you looking for?", context: "The person is on the Drive page."), refresh: { await load() }) {
            NIRoundButton(icon: "search", label: "Search") { AppRouter.shared.open(.search) }
        } content: {
            NISegments(options: [(.recent, "Recent"), (.folders, "Folders"), (.files, "Files")], selection: $shown)
            VStack(alignment: .leading, spacing: 0) {
                switch shown {
                case .recent: recentList
                case .folders: folderList
                case .files: fileList
                }
            }
            .padding(.top, 8)
        }
        .task(id: shown) { if !loaded { await load() } }
    }

    private var loaded: Bool { switch shown { case .recent: recent != nil; case .folders: folders != nil; case .files: files != nil } }

    @ViewBuilder private var recentList: some View {
        if let recent {
            if recent.isEmpty { NIEmpty(title: "Nothing here yet", detail: "Documents, spreadsheets and files come here.") }
            ForEach(recent) { item in
                CRMOpenRow(title: item.title, detail: item.detail.isEmpty ? nil : Text(item.detail), trail: "", route: item.route) { DriveIcon(kind: item.kind) }
            }
        } else { CRMFirstRead(problem: problem) { await load() } }
    }

    @ViewBuilder private var folderList: some View {
        if let folders {
            let top = folders.filter { folder in folder.parentId == nil || !folders.contains { $0.id == folder.parentId } }
            if top.isEmpty { NIEmpty(title: "No folders yet") }
            ForEach(top) { DriveFolderRow(folder: $0) }
        } else { CRMFirstRead(problem: problem) { await load() } }
    }

    @ViewBuilder private var fileList: some View {
        if let files {
            if files.isEmpty { NIEmpty(title: "No files yet", detail: "What you upload, and what comes with your meetings and to-dos, is here.") }
            LazyVStack(spacing: 0) {
                ForEach(files) { file in
                    CRMOpenRow(title: file.name, detail: detail(file), trail: "", route: .drive(.file(id: file.id))) { DriveIcon(kind: file.kind) }
                }
                if nextFiles != nil { ProgressView().frame(maxWidth: .infinity, minHeight: 60).task { await moreFiles() } }
            }
        } else { CRMFirstRead(problem: problem) { await load() } }
    }

    private func detail(_ file: DriveFile) -> Text? {
        let line = [file.from, DriveWords.size(file.fileSizeBytes)].compactMap { $0 }.joined(separator: ", ")
        return line.isEmpty ? nil : Text(line)
    }

    // MARK: - Reading

    struct FilesAnswer: Decodable { let files: [DriveFile]; let nextOffset: Int? }

    private func load() async {
        do {
            switch shown {
            case .recent: recent = try await readRecent()
            case .folders:
                struct Answer: Decodable { let folders: [DriveFolder] }
                let answer: Answer = try await AppAPI.call("GET", "/api/account/folders")
                folders = answer.folders.sorted { ($0.name ?? "").localizedStandardCompare($1.name ?? "") == .orderedAscending }
            case .files:
                let answer: FilesAnswer = try await AppAPI.call("GET", "/api/account/files", query: ["limit": "50"])
                files = answer.files
                nextFiles = answer.nextOffset
            }
            problem = nil
        } catch {
            problem = AppAPI.words(error)
            if loaded, !(error is CancellationError) { Toasts.shared.show(AppAPI.words(error)) }
        }
    }

    private func moreFiles() async {
        guard !fetching, let from = nextFiles else { return }
        fetching = true
        defer { fetching = false }
        guard let answer: FilesAnswer = try? await AppAPI.call("GET", "/api/account/files", query: ["limit": "50", "offset": "\(from)"]) else { return }
        let known = Set((files ?? []).map(\.id))
        files = (files ?? []) + answer.files.filter { !known.contains($0.id) }
        nextFiles = answer.nextOffset
    }

    /// The newest of the space's documents, spreadsheets and files, put together.
    private func readRecent() async throws -> [Item] {
        struct Documents: Decodable { let documents: [DriveDocument] }
        struct Sheets: Decodable { let spreadsheets: [DriveSheet] }
        async let papers: Documents = AppAPI.call("GET", "/api/account/documents")
        async let sheets: Sheets = AppAPI.call("GET", "/api/account/spreadsheets")
        async let uploads: FilesAnswer = AppAPI.call("GET", "/api/account/files", query: ["limit": "30"])
        let (a, b, c) = try await (papers, sheets, uploads)
        let me = SupabaseManager.shared.personName
        var items = a.documents.compactMap { one -> Item? in
            guard let at = AppAPI.date(one.updatedAt ?? one.createdAt) else { return nil }
            let who = one.createdByName.map { $0 == me ? "You" : LeadWords.first($0) }
            return Item(id: "d" + one.id, title: title(one.title), detail: DriveWords.touched(by: who, made: AppAPI.date(one.createdAt), changed: at), kind: .document, at: at, route: .drive(.document(id: one.id)))
        }
        items += b.spreadsheets.compactMap { one in
            guard let at = AppAPI.date(one.updatedAt ?? one.createdAt) else { return nil }
            return Item(id: "s" + one.id, title: title(one.title), detail: DriveWords.touched(by: nil, made: AppAPI.date(one.createdAt), changed: at), kind: .spreadsheet, at: at, route: .drive(.spreadsheet(id: one.id, title: title(one.title))))
        }
        items += c.files.compactMap { one in
            guard let at = AppAPI.date(one.createdAt) else { return nil }
            return Item(id: "f" + one.id, title: one.name, detail: one.from ?? "Added \(DriveWords.day(at))", kind: one.kind, at: at, route: .drive(.file(id: one.id)))
        }
        return Array(items.sorted { $0.at > $1.at }.prefix(40))
    }

    private func title(_ text: String?) -> String { text.flatMap { $0.isEmpty ? nil : $0 } ?? "No name" }
}

struct DriveFolderRow: View {
    let folder: DriveFolder
    var body: some View {
        CRMOpenRow(title: folder.name ?? "Folder", trail: "", route: .drive(.folder(id: folder.id, name: folder.name ?? "Folder"))) { DriveIcon(kind: .folder) }
    }
}

/// A folder. One that holds only pictures shows them side by side.
struct FolderPage: View {
    let id: String
    let name: String
    @State private var items: [DriveFolderItem]?
    @State private var inside: [DriveFolder] = []
    @State private var problem: String?
    @State private var shared: CRMShared?
    @State private var gathering = false

    private var photos: [DriveFolderItem] {
        guard let items, inside.isEmpty, !items.isEmpty, items.allSatisfy({ $0.kind == .image && $0.file?.storagePath != nil }) else { return [] }
        return items
    }

    var body: some View {
        NIPage(photos.isEmpty ? name : "\(name), \(photos.count == 1 ? "1 photo" : "\(photos.count) photos")",
               ask: NIAsk(placeholder: photos.isEmpty ? "Ask about this folder" : "“Find the ones with the back wall”", context: "The person is in the Drive folder \(name) (folder id \(id))."),
               refresh: { await load() }) {
            if !photos.isEmpty {
                NIRoundButton(icon: "share", label: "Share the photos") { Task { await share() } }.opacity(gathering ? 0.4 : 1).disabled(gathering)
            }
        } content: {
            if !photos.isEmpty {
                LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 3), count: 3), spacing: 3) {
                    ForEach(Array(photos.enumerated()), id: \.element.id) { number, photo in
                        Button { AppRouter.shared.open(.drive(.file(id: photo.id))) } label: { PhotoTile(path: photo.file?.storagePath ?? "", name: photo.title ?? "Photo") }
                            .buttonStyle(.niPress)
                            .accessibilityLabel("Photo \(number + 1), \(photo.title ?? "")")
                    }
                }
                .padding(.horizontal, -14)
            } else if let items {
                if items.isEmpty && inside.isEmpty { NIEmpty(title: "Nothing in here") }
                ForEach(inside) { DriveFolderRow(folder: $0) }
                ForEach(items) { item in
                    let day = AppAPI.date(item.updatedAt).map { "Changed \(DriveWords.day($0))" }
                    CRMOpenRow(title: item.title ?? "No name", detail: (item.route == nil ? "Opens on the computer" : day).map(Text.init), trail: "", route: item.route) { DriveIcon(kind: item.kind) }
                }
            } else { CRMFirstRead(problem: problem) { await load() } }
        }
        .task { await load() }
        .sheet(item: $shared) { CRMShareSheet(items: $0.items) }
    }

    private func load() async {
        struct Folder: Decodable { let items: [DriveFolderItem] }
        struct Folders: Decodable { let folders: [DriveFolder] }
        do {
            async let mine: Folder = AppAPI.call("GET", "/api/account/folders/\(AppAPI.segment(id))")
            async let all: Folders = AppAPI.call("GET", "/api/account/folders")
            let (folder, folders) = try await (mine, all)
            inside = folders.folders.filter { $0.parentId == id }
            items = folder.items
            problem = nil
        } catch {
            problem = AppAPI.words(error)
            if items != nil, !(error is CancellationError) { Toasts.shared.show(AppAPI.words(error)) }
        }
    }

    private func share() async {
        gathering = true
        defer { gathering = false }
        do {
            var urls: [URL] = []
            for photo in photos { if let path = photo.file?.storagePath { urls.append(try await DriveStore.file(path, named: photo.title ?? "Photo.jpg")) } }
            shared = CRMShared(items: urls)
        } catch { Toasts.shared.show(AppAPI.words(error)) }
    }
}

private struct PhotoTile: View {
    let path: String
    let name: String
    @State private var image: UIImage?

    var body: some View {
        Color.clear.aspectRatio(1, contentMode: .fit)
            .background(NI.muted)
            .overlay { if let image { Image(uiImage: image).resizable().scaledToFill() } }
            .clipped()
            .contentShape(Rectangle())
            .task {
                guard image == nil, let url = try? await DriveStore.file(path, named: name) else { return }
                image = await DriveStore.picture(url, side: 400)
            }
    }
}
