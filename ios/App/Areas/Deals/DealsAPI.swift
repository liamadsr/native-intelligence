import Foundation

struct DealPipeline: Identifiable, Equatable {
    let id: String
    let name: String
    let stages: [DealStage]
}

/// A column of a deals table: what it is called and how its values read.
struct DealField: Equatable {
    let key: String
    let label: String
    let type: String
    let currency: String?
}

/// A pipeline as the phone holds it. A deal is a row of a table.
struct DealBoard: Equatable {
    let pipeline: DealPipeline
    var version: Int
    let canEdit: Bool
    let fields: [DealField]
    var deals: [Deal]
    /// Every field's words, by deal and key: what a deal's page lists.
    var words: [String: [String: String]]
    /// People and linked records, named by their id.
    var names: [String: String]

    func who(_ deal: Deal) -> String? { (deal.contacts + deal.companies).compactMap { names[$0] }.first }
}

/// Deals over the website's table routes. Parsed by hand: a table's own keys must stay as they are.
@MainActor
enum DealsAPI {
    typealias Object = [String: Any]

    private static func object(_ method: String = "GET", _ path: String, query: [String: String?] = [:], body: Object? = nil) async throws -> Object {
        let data = try await AppAPI.data(method, path, query: query, body: body)
        guard let object = try JSONSerialization.jsonObject(with: data) as? Object else { throw URLError(.cannotParseResponse) }
        return object
    }

    /// The person's pipelines, the default one first.
    static func pipelines() async throws -> [DealPipeline] {
        let answer = try await object("GET", "/api/account/pipelines")
        let first = answer["default_id"] as? String
        let all = (answer["pipelines"] as? [Object] ?? []).compactMap { row -> DealPipeline? in
            guard let id = row["id"] as? String else { return nil }
            let stages = (row["stages"] as? [Object] ?? []).sorted { ($0["position"] as? Double ?? 0) < ($1["position"] as? Double ?? 0) }
                .compactMap { stage in (stage["name"] as? String).map { DealStage(name: $0, kind: stage["kind"] as? String ?? "open") } }
            return DealPipeline(id: id, name: row["name"] as? String ?? "Deals", stages: stages)
        }
        return all.filter { $0.id == first } + all.filter { $0.id != first }
    }

    /// The whole board, or only the one deal.
    static func board(_ pipeline: DealPipeline, only id: String? = nil) async throws -> DealBoard {
        let path = "/api/account/tables/\(AppAPI.segment(pipeline.id))"
        let table = try await object("GET", path)["table"] as? Object ?? [:]
        var rows: [Object] = [], names: [String: String] = [:]
        while true {
            let page = try await object("GET", path + "/rows", query: id.map { ["ids": $0] } ?? ["offset": "\(rows.count)", "limit": "200"])
            let found = page["rows"] as? [Object] ?? []
            rows += found
            names.merge(page["labels"] as? [String: String] ?? [:]) { $1 }
            guard id == nil, page["has_more"] as? Bool == true, !found.isEmpty, rows.count < 5000 else { break }
        }
        let fields = (table["columns"] as? [Object] ?? []).sorted { ($0["position"] as? Double ?? 0) < ($1["position"] as? Double ?? 0) }.compactMap { column -> DealField? in
            guard let key = column["key"] as? String else { return nil }
            return DealField(key: key, label: column["label"] as? String ?? key, type: column["field_type"] as? String ?? "text", currency: (column["config"] as? Object)?["currency"] as? String)
        }
        let deals = rows.compactMap(deal).sorted { $0.position < $1.position }
        var words: [String: [String: String]] = [:]
        for row in rows {
            guard let id = row["id"] as? String, let values = row["custom_fields"] as? Object else { continue }
            words[id] = Dictionary(uniqueKeysWithValues: fields.compactMap { field in say(values[field.key], as: field, names).map { (field.key, $0) } })
        }
        return DealBoard(pipeline: pipeline, version: table["version"] as? Int ?? 0, canEdit: table["can_edit"] as? Bool ?? false, fields: fields, deals: deals, words: words, names: names)
    }

    /// The board a deal is on, with only that deal in it.
    static func board(of id: String) async throws -> DealBoard {
        let row = try await object("GET", "/api/account/table-rows/\(AppAPI.segment(id))")
        guard let table = row["table_id"] as? String, let pipeline = try await pipelines().first(where: { $0.id == table }) else { throw EveHTTPError(status: 404, code: nil, message: "This deal isn’t here any more.") }
        return try await board(pipeline, only: id)
    }

    private static func deal(_ row: Object) -> Deal? {
        guard let id = row["id"] as? String else { return nil }
        let values = row["custom_fields"] as? Object ?? [:]
        let title = row["title"] as? String ?? ""
        return Deal(id: id, title: title.isEmpty ? "No name" : title, stage: values["stage"] as? String ?? "", value: money(values["value"], nil), contacts: values["contacts"] as? [String] ?? [],
                    companies: values["company"] as? [String] ?? [], closedAt: AppAPI.date(row["closed_at"] as? String), expectedClose: values["expected_close"] as? String,
                    position: row["position"] as? Double ?? Double(row["position"] as? String ?? "") ?? 0)
    }

    private static func money(_ value: Any?, _ fallback: String?) -> DealMoney? {
        guard let value = value as? Object, let amount = value["amount"] as? Double else { return nil }
        return DealMoney(amount: amount, currency: value["currency"] as? String ?? fallback ?? "USD")
    }

    private static func say(_ value: Any?, as field: DealField, _ names: [String: String]) -> String? {
        switch field.type {
        case "currency": return money(value, field.currency)?.words
        case "checkbox": return (value as? Bool).map { $0 ? "Yes" : "No" }
        case "date":
            guard let text = value as? String else { return nil }
            return AppAPI.date(text).map(day) ?? text
        default:
            if let list = value as? [String] {
                let known = field.type == "relation" ? list.compactMap { names[$0] } : list
                return known.isEmpty ? nil : known.joined(separator: ", ")
            }
            if let text = value as? String { return text.isEmpty ? nil : field.type == "person" ? names[text] : text }
            return (value as? NSNumber)?.doubleValue.formatted()
        }
    }

    /// "Friday, January 8", with the year when it is far off.
    static func day(_ date: Date) -> String {
        abs(date.timeIntervalSinceNow) < 300 * 86_400 ? date.formatted(.dateTime.weekday(.wide).month(.wide).day()) : date.formatted(.dateTime.month(.wide).day().year())
    }

    // MARK: - Changing

    struct Changed { let id: String?; let rows: [String] }

    /// One change, made on the table as it is now: when someone else changed it meanwhile, it is read again.
    static func change(_ table: String, version: Int?, _ op: Object) async throws -> Changed {
        let path = "/api/account/tables/\(AppAPI.segment(table))"
        func now() async throws -> Int { (try await object("GET", path)["table"] as? Object)?["version"] as? Int ?? 0 }
        var base = version
        for turn in 1...4 {
            if base == nil { base = try await now() }
            do {
                let answer = try await object("POST", path + "/ops", body: ["base_version": base ?? 0, "ops": [op]])
                return Changed(id: answer["change_id"] as? String, rows: answer["inserted_row_ids"] as? [String] ?? [])
            } catch let error as EveHTTPError where error.status == 409 && turn < 4 { base = nil }
        }
        throw EveHTTPError(status: 409, code: nil, message: "Someone else is changing the deals. Try again.")
    }

    static func undo(_ table: String, _ change: String) async throws {
        _ = try await object("POST", "/api/account/tables/\(AppAPI.segment(table))/undo", body: ["change_id": change])
    }

    /// Says what was done, with Undo by the change's id.
    static func offerUndo(_ words: String, _ table: String, _ change: Changed, then: @escaping @MainActor () async -> Void) {
        Toasts.shared.show(words, undo: change.id.map { id in
            {
                do { try await undo(table, id) } catch { Toasts.shared.show(AppAPI.words(error)) }
                await then()
            }
        })
    }

    // MARK: - Around a deal

    struct About: Decodable, Identifiable, Equatable {
        let id: String
        let title: String?
        struct Who: Decodable, Equatable { let displayName: String? }
        let dueAt: String?
        let assignee: Who?
    }

    /// The to-dos about it that aren't done.
    static func todos(_ id: String) async throws -> [About] {
        struct Answer: Decodable { let data: [About] }
        let answer: Answer = try await AppAPI.call("POST", "/api/account/views/query", body: [
            "entity_type": "action", "filters": [["id": "__scope_row", "field": "about_row_id", "operator": "is", "value": id]], "completed_filter": "none", "per_page": 20])
        return answer.data
    }

    struct Linked: Decodable, Identifiable, Equatable { let type: String; let id: String; let label: String? }

    /// The documents and spreadsheets that name it.
    static func papers(_ id: String) async throws -> [Linked] {
        struct Answer: Decodable { let references: [Linked] }
        let answer: Answer = try await AppAPI.call("GET", "/api/account/entities/data_row/\(AppAPI.segment(id))/references")
        return answer.references.filter { ["document", "spreadsheet"].contains($0.type) }
    }

    static func files(_ id: String) async throws -> [DriveFile] {
        struct Answer: Decodable { let attachments: [DriveFile] }
        let answer: Answer = try await AppAPI.call("GET", "/api/account/attachments", query: ["data_row_id": id])
        return answer.attachments
    }
}
