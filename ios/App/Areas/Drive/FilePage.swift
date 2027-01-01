import QuickLook
import SwiftUI

/// A file: a picture as it is, a PDF by its first page, anything else by its name. It opens in full on a press.
struct FilePage: View {
    let id: String
    @State private var file: DriveFile?
    @State private var url: URL?
    @State private var picture: UIImage?
    @State private var paper: DriveStore.Paper?
    @State private var problem: String?
    @State private var unread = false
    @State private var opened: URL?
    @State private var shared: CRMShared?

    private var name: String { file.map { DriveWords.stem($0.name) } ?? "" }

    var body: some View {
        NIPage(leading: .back, ask: NIAsk(placeholder: "Ask about it", context: file.map { "The person is looking at the file \($0.name) (attachment id \(id))." }),
               refresh: { await load() }) { EmptyView() } trailing: {
            if let url { NIRoundButton(icon: "share", label: "Share") { shared = CRMShared(items: [url]) } }
        } content: {
            if let file { content(file) } else { CRMFirstRead(problem: problem) { await load() } }
        }
        .task { await load() }
        .quickLookPreview($opened)
        .sheet(item: $shared) { CRMShareSheet(items: $0.items) }
    }

    @ViewBuilder private func content(_ file: DriveFile) -> some View {
        CRMPageName(text: name)
        let line = [paper.map { $0.pages == 1 ? "1 page" : "\($0.pages) pages" }, DriveWords.size(file.fileSizeBytes), file.from].compactMap { $0 }.joined(separator: ". ")
        if !line.isEmpty { CRMQuietLine(text: line + ".").padding(.top, 2) }
        if let image = picture ?? paper?.first {
            Button { open(file) } label: {
                Image(uiImage: image).resizable().scaledToFit()
                    .clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
                    .overlay { RoundedRectangle(cornerRadius: 6, style: .continuous).strokeBorder(NI.line) }
            }
            .buttonStyle(.niPress)
            .disabled(file.fromForm == true)
            .accessibilityLabel("Open \(name)")
            .padding(.top, 14)
        } else if unread {
            NILoadFailed(message: "The file didn’t come down.") { Task { await fetch(file) } }
        } else if url == nil {
            ProgressView().frame(maxWidth: .infinity).padding(.top, 60)
        } else if file.fromForm == true {
            // A stranger's file: it is handed on, never opened here.
            NIEmpty(title: "Sent by someone through a form", detail: "Share it to open it in another app.")
        } else {
            Button("Open it") { open(file) }.buttonStyle(.niPrimary).padding(.top, 18)
        }
        if file.kind == .pdf, url != nil, file.fromForm != true {
            CRMQuietLine(text: "You can’t sign it here yet. Share it to sign it in another app.").padding(.top, 14)
        }
    }

    private func open(_ file: DriveFile) { if file.fromForm != true { opened = url } }

    private func load() async {
        do {
            let found = try await DriveStore.one(id)
            file = found
            problem = nil
            await fetch(found)
        } catch {
            problem = AppAPI.words(error)
            if file != nil, !(error is CancellationError) { Toasts.shared.show(AppAPI.words(error)) }
        }
    }

    private func fetch(_ file: DriveFile) async {
        guard let path = file.storagePath else { unread = true; return }
        unread = false
        do {
            let here = try await DriveStore.file(path, named: file.name)
            url = here
            guard file.fromForm != true else { return }
            if file.kind == .image { picture = await DriveStore.picture(here, side: 1600) }
            if file.kind == .pdf { paper = await DriveStore.paper(here) }
        } catch { if !(error is CancellationError) { unread = true } }
    }
}
