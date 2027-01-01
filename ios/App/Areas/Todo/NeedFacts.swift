import Foundation

/// What a card carries besides its title: read as it comes, since every kind has fields of its own.
struct NeedFacts {
    let payload: [String: Any]

    func words(_ key: String) -> String? {
        guard let text = payload[key] as? String, !text.isEmpty else { return nil }
        return text
    }

    var captureID: UUID? { words("capture_id").flatMap(UUID.init(uuidString:)) }
    var captureTitle: String? { words("capture_title") }
    /// The words it was heard in.
    var quote: String? { words("trigger_quote") ?? words("quote") }
    var tool: String? { words("tool") }
    var post: String? { (payload["post_draft"] as? [String: Any])?["text"] as? String }
    private var input: [String: Any] { payload["input"] as? [String: Any] ?? [:] }

    /// What the held step would do, as names and values a person can read. Ids and nested parts are left out.
    var fields: [(name: String, value: String)] {
        input.keys.sorted().compactMap { key in
            guard key != "id", !key.hasSuffix("_id"), !key.hasSuffix("Id"), let value = Self.plain(input[key]), value.count <= 400 else { return nil }
            return (TodoRules.label(key), value)
        }
    }

    /// The things it would buy, with their prices, when the step lists them.
    var lines: [(name: String, price: String?)] {
        guard let items = (input["items"] ?? input["line_items"]) as? [[String: Any]] else { return [] }
        return items.compactMap { item in
            guard let name = (item["name"] ?? item["title"] ?? item["description"]) as? String else { return nil }
            return (name, Self.plain(item["price"] ?? item["amount"] ?? item["total"]))
        }
    }

    func costsMoney(_ item: NeedItem) -> Bool {
        TodoRules.costsMoney(kind: item.kind, texts: texts(item), tool: tool, fields: Array(input.keys))
    }

    func texts(_ item: NeedItem) -> [String] {
        [item.title, item.detail, words("display_text"), words("description")].compactMap { $0 } + input.values.compactMap { $0 as? String }
    }

    private static func plain(_ value: Any?) -> String? {
        switch value {
        case let text as String: text.isEmpty ? nil : text
        case let number as NSNumber: CFGetTypeID(number) == CFBooleanGetTypeID() ? (number.boolValue ? "Yes" : "No") : number.stringValue
        case let list as [String]: list.isEmpty ? nil : list.joined(separator: ", ")
        default: nil
        }
    }

    @MainActor private static func all() async throws -> [[String: Any]] {
        let data = try await AppAPI.data("GET", "/api/account/attention-items")
        let answer = try JSONSerialization.jsonObject(with: data) as? [String: Any] ?? [:]
        return (answer["items"] as? [[String: Any]] ?? []) + (answer["asks"] as? [[String: Any]] ?? [])
    }

    /// The card as the website holds it now; nil when it is settled.
    @MainActor static func card(_ id: String) async throws -> NeedFacts? {
        try await all().first { $0["id"] as? String == id }.map { NeedFacts(payload: $0["payload"] as? [String: Any] ?? [:]) }
    }

    /// The cards that wait because of one meeting.
    @MainActor static func cards(from capture: UUID) async throws -> Set<String> {
        Set(try await all().filter { NeedFacts(payload: $0["payload"] as? [String: Any] ?? [:]).captureID == capture }.compactMap { $0["id"] as? String })
    }
}

/// A job of an agent's: what it is, how far, what it asks and what it made.
struct JobAnswer: Decodable {
    let item: Item
    let run: Run?
    let output: Output?

    struct Item: Decodable {
        let id: String
        let title: String?
        let status: String
        let currentStep: String?
        let progress: Progress?
        let plan: Plan?
        let resultSummary: String?
        let errorMessage: String?
        let needs: Needs?
        let source: Source?
        let deliverables: [Deliverable]?
        let createdAt: String?
        let agentRunId: String?
        let aiTeamMemberId: String?
    }
    struct Progress: Decodable { let steps: [Step]? }
    struct Step: Decodable { let at: String?; let text: String? }
    struct Plan: Decodable {
        let steps: [Step]?
        struct Step: Decodable { let text: String?; let status: String? }
    }
    struct Needs: Decodable { let kind: String?; let questions: [Question]? }
    struct Question: Decodable, Equatable {
        let question: String?
        let options: [Option]?
        struct Option: Decodable, Equatable { let label: String?; let description: String? }
    }
    struct Source: Decodable {
        let captureId: String?
        let actionId: String?
        let provenance: Provenance?
        struct Provenance: Decodable { let quote: String? }
    }
    struct Deliverable: Decodable, Equatable { let type: String?; let id: String?; let label: String? }
    struct Run: Decodable { let id: String?; let status: String? }
    struct Output: Decodable {
        let narrative: String?
        let error: String?
        let drafts: [Draft]?
        struct Draft: Decodable { let id: String; let subject: String?; let status: String? }
    }

    var runID: String? { run?.id ?? item.agentRunId }

    @MainActor static func load(_ id: String) async throws -> JobAnswer {
        try await AppAPI.call("GET", "/api/account/activity/\(AppAPI.segment(id))")
    }
}

extension JobAnswer.Deliverable {
    /// The page of this app that shows it, where there is one.
    var route: AppRoute? {
        guard let id else { return nil }
        switch type {
        case "document": return .drive(.document(id: id))
        case "contact": return .people(.person(id: id))
        case "company": return .people(.company(id: id))
        case "action": return UUID(uuidString: id).map { .todo(.action(id: $0)) }
        case "capture": return UUID(uuidString: id).map { .captures(.capture(id: $0)) }
        default: return nil
        }
    }

    var link: URL? {
        guard type == "url" || type == "pr", let id, let url = URL(string: id), url.scheme == "https" else { return nil }
        return url
    }
}
