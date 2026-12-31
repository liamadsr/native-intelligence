import MarkdownUI
import SwiftUI

/// A document, to read and to type in.
struct DocumentPage: View {
    let id: String
    @State private var document: DriveDocument?
    @State private var problem: String?
    @State private var sheet: Sheet?
    /// Words typed while someone else changed the document: neither is thrown away without asking.
    @State private var clash: Clash?

    private struct Clash { let words: String; let revision: Int }
    private enum Sheet: Identifiable {
        case edit(words: String, revision: Int?), sharing, share(CRMShared)
        var id: String { switch self { case .edit: "edit"; case .sharing: "sharing"; case .share: "share" } }
    }
    private struct Answer: Decodable { let document: DriveDocument }

    private var title: String { document?.title.flatMap { $0.isEmpty ? nil : $0 } ?? "No name" }
    private var path: String { "/api/account/documents/\(AppAPI.segment(id))" }

    var body: some View {
        NIPage(leading: .back, ask: NIAsk(placeholder: "Ask, or change it", context: document.map { _ in "The person is reading the document \(title) (document id \(id))." }),
               refresh: { await load() }) { EmptyView() } trailing: {
            if let document {
                NIRoundButton(icon: "share", label: "Share") { sheet = .sharing }
                if document.canEdit == true { NIRoundButton(icon: "pencil", label: "Type in it") { sheet = .edit(words: document.content ?? "", revision: document.revision) } }
            }
        } content: {
            if let document { content(document) } else { CRMFirstRead(problem: problem) { await load() } }
        }
        .task { await load() }
        .sheet(item: $sheet) { sheet in
            switch sheet {
            case .edit(let words, let revision): CRMWordsEditor(title: title, words: words) { await save($0, over: revision) }
            case .sharing: sharing
            case .share(let shared): CRMShareSheet(items: shared.items)
            }
        }
        .alert("Someone changed it while you typed", isPresented: Binding { clash != nil } set: { if !$0 { clash = nil } }, presenting: clash) { clash in
            Button("Keep mine") { Task { 
                guard let problem = await save(clash.words, over: clash.revision) else { return }
                Toasts.shared.show(problem)
                // The words are only here: ask again.
                try? await Task.sleep(for: .milliseconds(500))
                self.clash = clash
            } }
            Button("Copy mine, keep theirs") { UIPasteboard.general.string = clash.words; Toasts.shared.show("Your words are copied") }
        } message: { _ in Text("Yours can take the place of theirs. Or keep theirs, with your words copied so you can put them in.") }
    }

    @ViewBuilder private func content(_ document: DriveDocument) -> some View {
        Text(title).ni(.big).foregroundStyle(NI.foreground).fixedSize(horizontal: false, vertical: true).accessibilityAddTraits(.isHeader)
        let who = document.createdByName.map { $0 == SupabaseManager.shared.personName ? "You" : LeadWords.first($0) }
        let line = DriveWords.touched(by: who, made: AppAPI.date(document.createdAt), changed: AppAPI.date(document.updatedAt))
        if !line.isEmpty { CRMQuietLine(text: line).padding(.top, 2) }
        if let words = document.content, !words.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { DocumentWords(text: words).padding(.top, 16) }
        else { NIEmpty(title: "Nothing written yet") }
    }

    private var sharing: some View {
        NISheet {
            NISheetRow(icon: "file-text", title: "Send a copy", detail: "The words as they are now") { leave { sheet = .share(CRMShared(items: ["\(title)\n\n\(document?.content ?? "")"])) } }
            NISheetRow(icon: "link", title: "Make a link", detail: "Anyone who has the link can read it") { leave { Task { await link() } } }
        }
    }

    private func leave(_ then: @escaping @MainActor () -> Void) {
        sheet = nil
        Task { try? await Task.sleep(for: .milliseconds(350)); then() }
    }

    private func load() async {
        do {
            let answer: Answer = try await AppAPI.call("GET", path)
            document = answer.document
            problem = nil
        } catch {
            problem = AppAPI.words(error)
            if document != nil, !(error is CancellationError) { Toasts.shared.show(AppAPI.words(error)) }
        }
    }

    private func save(_ words: String, over revision: Int?) async -> String? {
        do {
            let _: AppAPI.Done = try await AppAPI.call("PATCH", path, body: ["content": words, "base_revision": revision ?? 0])
            await load()
            Toasts.shared.show("Saved")
            return nil
        } catch let error as EveHTTPError where error.status == 409 {
            // The page behind shows theirs; the question comes up once the editor is down.
            await load()
            guard let now = document?.revision, now != revision else { return AppAPI.words(error) }
            Task { try? await Task.sleep(for: .milliseconds(500)); clash = Clash(words: words, revision: now) }
            return nil
        } catch { return AppAPI.words(error) }
    }

    private func link() async {
        struct Made: Decodable { struct Share: Decodable { let id: String?; let shareUrl: String? }; let share: Share }
        do {
            let made: Made = try await AppAPI.call("POST", "/api/account/shares", body: ["shareable_type": "document", "shareable_id": id, "share_type": "link"])
            guard let url = made.share.shareUrl.flatMap(URL.init(string:)) else { return Toasts.shared.show("The link didn’t come back. Try again.") }
            sheet = .share(CRMShared(items: [url]))
        } catch { Toasts.shared.show(AppAPI.words(error)) }
    }
}

/// A document's Markdown in the app's look: small bold headings, roomy lines, the app's one checkbox.
struct DocumentWords: View {
    let text: String

    var body: some View {
        Markdown(text)
            .markdownTextStyle {
                FontFamily(.custom("NIInter-Regular"))
                FontSize(17)
                ForegroundColor(NI.foreground)
            }
            .markdownTextStyle(\.link) { ForegroundColor(NI.selectedInk) }
            .markdownTextStyle(\.strong) { FontFamily(.custom("NIInter-SemiBold")) }
            .markdownTextStyle(\.code) { FontFamilyVariant(.monospaced); FontSize(.em(0.9)) }
            .markdownBlockStyle(\.paragraph) { $0.label.relativeLineSpacing(.em(0.24)).markdownMargin(top: 0, bottom: 10) }
            .markdownBlockStyle(\.heading1) { heading($0.label, 20, top: 26) }
            .markdownBlockStyle(\.heading2) { heading($0.label, 15, top: 22) }
            .markdownBlockStyle(\.heading3) { heading($0.label, 15, top: 18) }
            .markdownBlockStyle(\.heading4) { heading($0.label, 15, top: 18) }
            .markdownBlockStyle(\.listItem) { $0.label.markdownMargin(top: .em(0.3)) }
            .markdownBlockStyle(\.blockquote) { quote in
                quote.label.padding(.leading, 14).overlay(alignment: .leading) { RoundedRectangle(cornerRadius: 1.5).fill(NI.line).frame(width: 3) }
            }
            .todoMarks()
            .textSelection(.enabled)
    }

    private func heading(_ label: some View, _ size: CGFloat, top: CGFloat) -> some View {
        label.markdownTextStyle { FontFamily(.custom("NIInter-SemiBold")); FontSize(size) }.markdownMargin(top: top, bottom: 6)
    }
}
