import Foundation

/// What was made for the person. The website has no one list of it, so this puts together what it does
/// have: the documents an agent wrote, every document and spreadsheet by its last change, and what was
/// changed on the website.
@MainActor
final class MadeStore: ObservableObject {
    static let shared = MadeStore()

    struct Card: Identifiable {
        let id: String, title: String, words: String, line: String
    }
    struct Row: Identifiable {
        let id: String, title: String, detail: String, at: Date, route: AppRoute
        /// Nil for a page of the website.
        let kind: DriveKind?
    }

    @Published private(set) var new: [Card] = []
    @Published private(set) var recent: [Row] = []
    @Published private(set) var loaded = false
    @Published private(set) var problem: String?
    /// What couldn't be read, so an empty list isn't taken for "there is nothing".
    @Published private(set) var pagesProblem: String?
    private var space: UUID?

    var pages: [Row] { recent.filter { $0.kind == nil } }
    var docs: [Row] { recent.filter { $0.kind != nil } }

    /// How long something made for the person stays under New when they don't open it.
    private static let newFor: TimeInterval = 14 * 86_400

    private init() {}

    func forget() {
        space = nil
        new = []
        recent = []
        loaded = false
        problem = nil
        pagesProblem = nil
    }

    private struct Feed: Decodable {
        struct Actor: Decodable { let kind: String?; let name: String?; let me: Bool? }
        struct Event: Decodable { let at: String?; let actor: Actor? }
        struct Entry: Decodable { let id: String; let last: Event? }
        let entries: [Entry]?
    }
    private struct Documents: Decodable { let documents: [DriveDocument] }
    private struct Sheets: Decodable { let spreadsheets: [DriveSheet] }

    func load() async {
        guard let here = AppAPI.workspace else { return }
        if here != space { forget(); space = here }
        do {
            async let papers: Documents = AppAPI.call("GET", "/api/account/documents")
            async let sheets: Sheets = AppAPI.call("GET", "/api/account/spreadsheets")
            async let agents: Feed = AppAPI.call("GET", "/api/account/feed", query: ["actor": "agent", "kinds": "document", "limit": "50"])
            async let anyone = try? AppAPI.call("GET", "/api/account/feed", query: ["kinds": "document", "limit": "50"]) as Feed
            async let site = pagesRead()
            let (written, tables, made) = try await (papers, sheets, agents)
            let (touched, website) = await (anyone, site)
            guard space == here, AppAPI.workspace == here else { return }

            let lasts = Dictionary((touched?.entries ?? []).compactMap { entry in entry.last.map { (entry.id, $0) } }) { a, _ in a }
            let byAgent = Dictionary((made.entries ?? []).compactMap { entry in entry.last.map { (entry.id, $0) } }) { a, _ in a }
            let opened = Self.opened
            let fresh = written.documents.compactMap { one -> (Date, Card)? in
                guard let wrote = byAgent[one.id], !opened.contains(one.id), let at = AppAPI.date(wrote.at ?? one.createdAt), at.timeIntervalSinceNow > -Self.newFor else { return nil }
                let who = wrote.actor?.name ?? NeedsYou.shared.agentCalled
                return (at, Card(id: one.id, title: Self.title(one.title), words: one.words, line: "Doc by \(who), \(DriveWords.day(at))"))
            }
            .sorted { $0.0 > $1.0 }
            new = fresh.map(\.1)
            let shown = Set(new.map(\.id))

            var rows = written.documents.compactMap { one -> Row? in
                guard !shown.contains(one.id), let at = AppAPI.date(one.updatedAt ?? one.createdAt) else { return nil }
                return Row(id: "d" + one.id, title: Self.title(one.title), detail: Self.line(lasts[one.id], made: AppAPI.date(one.createdAt), at: at), at: at, route: .drive(.document(id: one.id)), kind: .document)
            }
            rows += tables.spreadsheets.compactMap { one in
                guard let at = AppAPI.date(one.updatedAt ?? one.createdAt) else { return nil }
                return Row(id: "s" + one.id, title: Self.title(one.title), detail: DriveWords.touched(by: nil, made: AppAPI.date(one.createdAt), changed: at), at: at,
                           route: .drive(.spreadsheet(id: one.id, title: Self.title(one.title))), kind: .spreadsheet)
            }
            rows += website.map { one in
                Row(id: "w" + one.id, title: one.title ?? "A change to your website", detail: one.date.map { "Changed \(DriveWords.day($0))" } ?? "", at: one.date ?? .distantPast, route: .grow(.website), kind: nil)
            }
            recent = Array(rows.sorted { $0.at > $1.at }.prefix(40))
            problem = nil
            loaded = true
        } catch is CancellationError {
        } catch let error as URLError where error.code == .cancelled {
        } catch {
            guard space == here, AppAPI.workspace == here else { return }
            problem = AppAPI.words(error)
            if loaded { Toasts.shared.show(AppAPI.words(error)) }
        }
    }

    private func pagesRead() async -> [KeptSite.Changed] {
        do {
            let site = try await GrowAPI.site()
            pagesProblem = nil
            return site.changed ?? []
        } catch let error as EveHTTPError where [403, 404].contains(error.status) {
            // This workspace has no website part.
            pagesProblem = nil
            return []
        } catch {
            if !Task.isCancelled { pagesProblem = AppAPI.words(error) }
            return []
        }
    }

    /// "You changed it Sunday", where the record says who; the day alone where it doesn't.
    private static func line(_ last: Feed.Event?, made: Date?, at: Date) -> String {
        guard let actor = last?.actor, let who = actor.me == true ? "You" : actor.name.map(LeadWords.first),
              let when = AppAPI.date(last?.at), abs(when.timeIntervalSince(at)) < 86_400 else { return DriveWords.touched(by: nil, made: made, changed: at) }
        let same = made.map { at.timeIntervalSince($0) < 120 } ?? false
        return "\(who) \(same ? "made" : "changed") it \(DriveWords.day(at))"
    }

    private static func title(_ text: String?) -> String { text.flatMap { $0.isEmpty ? nil : $0 } ?? "No name" }

    // MARK: - Opened

    private static let key = "ni.made.opened"
    /// What was opened on this phone. The website keeps no note of it.
    private static var opened: [String] { PreviewOr.defaults?.stringArray(forKey: key) ?? [] }

    func open(_ card: Card) {
        if !Self.opened.contains(card.id) { PreviewOr.defaults?.set(Array((Self.opened + [card.id]).suffix(500)), forKey: Self.key) }
        AppRouter.shared.open(.drive(.document(id: card.id)))
    }
}

/// The phone's own memory, which the preview over made-up data leaves alone.
enum PreviewOr {
    @MainActor static var defaults: UserDefaults? {
        #if DEBUG
        if PreviewServer.on { return nil }
        #endif
        return .standard
    }
}
