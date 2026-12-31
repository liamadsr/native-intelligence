import Foundation

enum GrowRules {
    /// 1st, 2nd, 3rd, 11th, 22nd.
    static func place(_ n: Int) -> String {
        if (11...13).contains(n % 100) { return "\(n)th" }
        return switch n % 10 {
        case 1: "\(n)st"
        case 2: "\(n)nd"
        case 3: "\(n)rd"
        default: "\(n)th"
        }
    }

    /// An email's blanks in people's words: {{first_name|there}} is "[first name]".
    static func blanks(_ template: String) -> String {
        guard let blank = try? Regex(#"\{\{\s*([A-Za-z0-9_]+)\s*(\|[^{}]*)?\}\}"#) else { return template }
        return template.replacing(blank) { match in
            "[\((match.output[1].substring.map(String.init) ?? "").replacingOccurrences(of: "_", with: " ").lowercased())]"
        }
    }

    /// "/our-shops/" as a page's name: "Our shops"; the root is the front page.
    static func pageName(_ path: String) -> String {
        let last = path.split(separator: "?").first?.split(separator: "/").last.map(String.init) ?? ""
        let words = (last.removingPercentEncoding ?? last).replacingOccurrences(of: "-", with: " ").replacingOccurrences(of: "_", with: " ").replacingOccurrences(of: ".html", with: "")
        return words.isEmpty || words == "index" ? "Front page" : words.prefix(1).uppercased() + words.dropFirst()
    }

    static func people(_ n: Int) -> String { "\(n) \(n == 1 ? "person" : "people")" }
}
