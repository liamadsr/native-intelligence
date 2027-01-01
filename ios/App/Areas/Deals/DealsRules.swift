import Foundation

struct DealMoney: Equatable {
    var amount: Double
    var currency: String

    /// "$4,800", with cents only where there are some.
    var words: String {
        let whole = amount.rounded() == amount
        return amount.formatted(.currency(code: currency).presentation(.narrow).precision(.fractionLength(whole ? 0 : 2)))
    }
}

struct DealStage: Equatable, Hashable {
    let name: String
    /// open, won or lost
    let kind: String
}

struct Deal: Identifiable, Equatable {
    let id: String
    var title: String
    var stage: String
    var value: DealMoney?
    /// The people and the companies on it, by id.
    var contacts: [String]
    var companies: [String]
    var closedAt: Date?
    var expectedClose: String?
    var position: Double
}

/// The board added up.
enum DealSums {
    /// Kept apart by currency, the biggest first: dollars and euros don't add up.
    static func total(_ deals: [Deal]) -> [DealMoney] {
        var sums: [String: Double] = [:]
        for value in deals.compactMap(\.value) { sums[value.currency, default: 0] += value.amount }
        return sums.map { DealMoney(amount: $0.value, currency: $0.key) }.sorted { ($0.amount, $1.currency) > ($1.amount, $0.currency) }
    }

    static func words(_ sums: [DealMoney]) -> String? { sums.isEmpty ? nil : sums.map(\.words).joined(separator: " + ") }

    static func kind(of deal: Deal, in stages: [DealStage]) -> String { stages.first { $0.name == deal.stage }?.kind ?? "open" }

    static func open(_ deals: [Deal], _ stages: [DealStage]) -> [Deal] { deals.filter { kind(of: $0, in: stages) == "open" } }

    static func won(_ deals: [Deal], _ stages: [DealStage], in month: Date, calendar: Calendar = .current) -> [Deal] {
        deals.filter { deal in kind(of: deal, in: stages) == "won" && deal.closedAt.map { calendar.isDate($0, equalTo: month, toGranularity: .month) } == true }
    }

    /// "7 open deals. $6,480 won in December."
    static func line(_ deals: [Deal], _ stages: [DealStage], now: Date = .now) -> String {
        let open = open(deals, stages).count
        var line = open == 1 ? "1 open deal." : "\(open) open deals."
        if let won = words(total(won(deals, stages, in: now))) { line += " \(won) won in \(now.formatted(.dateTime.month(.wide)))." }
        return line
    }
}

/// One line about a new deal: "Opening night for the theater, $1,200".
struct SpokenDeal: Equatable {
    var title = ""
    var amount: Double?
    /// Nil where the line names none: the pipeline's own is used.
    var currency: String?

    init(_ line: String) {
        var rest = line
        let number = #"\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?"#
        let patterns = [#"([$€£])\s?(\#(number))\s?(k\b)?"#, #"()(\#(number))\s?(k)?\s?(?:dollars|euros|pounds)\b"#]
        for pattern in patterns {
            guard let regex = try? NSRegularExpression(pattern: pattern, options: .caseInsensitive),
                  let match = regex.firstMatch(in: rest, range: NSRange(rest.startIndex..., in: rest)), let whole = Range(match.range, in: rest) else { continue }
            func group(_ n: Int) -> String { Range(match.range(at: n), in: rest).map { String(rest[$0]) } ?? "" }
            amount = Double(group(2).replacingOccurrences(of: ",", with: "")).map { group(3).isEmpty ? $0 : $0 * 1000 }
            let found = rest[whole].lowercased()
            currency = found.contains("€") || found.contains("euro") ? "EUR" : found.contains("£") || found.contains("pound") ? "GBP" : "USD"
            rest.removeSubrange(whole)
            break
        }
        // What the amount leaves behind: a comma, "for", "worth".
        rest = rest.replacingOccurrences(of: #"\s{2,}"#, with: " ", options: .regularExpression)
        rest = rest.replacingOccurrences(of: #"[\s,;.]+(?:for|worth|at)?[\s,;.]*$"#, with: "", options: [.regularExpression, .caseInsensitive])
        rest = rest.replacingOccurrences(of: #"\s+,"#, with: ",", options: .regularExpression).trimmingCharacters(in: CharacterSet(charactersIn: " ,;"))
        title = String((rest.prefix(1).uppercased() + rest.dropFirst()).prefix(200))
    }
}
