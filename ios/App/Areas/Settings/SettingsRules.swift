import Foundation

enum SettingsRules {
    /// "Google", "Google and Stripe", "Google, Stripe and 2 more".
    static func summary(_ names: [String]) -> String {
        var seen: Set<String> = []
        let names = names.filter { seen.insert($0).inserted }
        switch names.count {
        case 0: return "Nothing yet"
        case 1: return names[0]
        case 2: return "\(names[0]) and \(names[1])"
        default: return "\(names[0]), \(names[1]) and \(names.count - 2) more"
        }
    }

    /// The service a server names, as people write it.
    static func provider(_ id: String) -> String {
        switch id.lowercased() {
        case "google": "Google"
        case "microsoft": "Microsoft"
        case "github": "GitHub"
        case "linear": "Linear"
        case "jira", "atlassian": "Jira"
        case "asana": "Asana"
        default: id.prefix(1).uppercased() + id.dropFirst()
        }
    }

    /// "Mail and calendar", from what each account may reach.
    static func reach(_ capabilities: [String]) -> String {
        let words = capabilities.map { capability in
            switch capability {
            case "email", "mail": "mail"
            case "calendar": "calendar"
            case "contacts": "contacts"
            case "drive": "files"
            default: capability.replacingOccurrences(of: "_", with: " ")
            }
        }
        var seen: Set<String> = []
        // Mail first, as everywhere in the app.
        let once = words.filter { seen.insert($0).inserted }.sorted { ($0 == "mail" ? 0 : 1, $0) < ($1 == "mail" ? 0 : 1, $1) }
        let line = once.count < 2 ? once.first ?? "" : once.dropLast().joined(separator: ", ") + " and " + once.last!
        return line.prefix(1).uppercased() + line.dropFirst()
    }
}
