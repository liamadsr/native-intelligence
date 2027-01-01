import Foundation

/// The words and rules of the agents' pages that need no app around them.
enum AgentsRules {
    /// The website's rule for an agent's name: 30 long, letters, spaces, hyphens and apostrophes.
    static func cleanName(_ typed: String) -> String? {
        let name = typed.split(whereSeparator: \.isWhitespace).joined(separator: " ")
        guard !name.isEmpty, name.count <= 30 else { return nil }
        let fits = name.unicodeScalars.allSatisfy { CharacterSet.letters.contains($0) || CharacterSet.nonBaseCharacters.contains($0) || " -'’".unicodeScalars.contains($0) }
        return fits && name.contains(where: \.isLetter) ? name : nil
    }

    /// "18:00" as people say it: "6 PM", "6:30 PM".
    static func clock(_ time: String?) -> String? {
        let parts = (time ?? "").split(separator: ":").compactMap { Int($0) }
        guard parts.count == 2, (0..<24).contains(parts[0]), (0..<60).contains(parts[1]) else { return nil }
        let hour = parts[0] % 12 == 0 ? 12 : parts[0] % 12
        return parts[1] == 0 ? "\(hour) \(parts[0] < 12 ? "AM" : "PM")" : String(format: "%d:%02d %@", hour, parts[1], parts[0] < 12 ? "AM" : "PM")
    }

    static let weekdays = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]

    /// When something runs: "Every Sunday at 6 PM", or what sets it off.
    static func when(trigger: String?, cadence: String?, time: String?, weekday: Int?, day: Int?) -> String {
        guard trigger == "schedule" else {
            return switch trigger {
            case "capture_processed": "After every recording"
            case "calendar_event": "Around an event on your calendar"
            case "email_received": "When an email comes in"
            case "chat_message": "When something is said in team chat"
            case "document_created": "When a document is made"
            case "record_created": "When a row is added to a table"
            case "contact_created": "When a contact is added"
            case "page_changed": "When a web page changes"
            case "quote_received": "When a quote comes in"
            case "pr_status_changed": "When a website change moves on"
            case "entity_status_change": "When something changes status"
            default: "When something sets it off"
            }
        }
        let at = clock(time).map { " at \($0)" } ?? ""
        return switch cadence {
        case "hourly": "Every hour"
        case "daily": "Every day\(at)"
        case "weekdays": "Every weekday\(at)"
        case "weekly": (weekday.flatMap { weekdays.indices.contains($0) ? "Every \(weekdays[$0])" : nil } ?? "Every week") + at
        case "monthly": (day.map { "Every month on day \($0)" } ?? "Every month") + at
        case "once": "One time"
        default: "On a schedule"
        }
    }

    /// "One", "Two", and digits from ten on.
    private static func number(_ count: Int) -> String {
        let words = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine"]
        return words.indices.contains(count) ? words[count] : "\(count)"
    }

    /// "Four things need you".
    static func needYou(_ count: Int) -> String { "\(number(count)) \(count == 1 ? "thing needs" : "things need") you" }

    /// "On two things now", or "Free right now".
    static func onNow(_ count: Int) -> String {
        count == 0 ? "Free right now" : "On \(number(count).lowercased()) \(count == 1 ? "thing" : "things") now"
    }

    /// How many things were finished yesterday, or nil when the list may not reach back that far.
    static func doneYesterday(finished: [Date], oldest: Date?, limit: Int, count: Int, now: Date, calendar: Calendar = .current) -> Int? {
        let today = calendar.startOfDay(for: now)
        guard let yesterday = calendar.date(byAdding: .day, value: -1, to: today) else { return nil }
        if count >= limit, let oldest, oldest > yesterday { return nil }
        return finished.filter { $0 >= yesterday && $0 < today }.count
    }

    /// A made step in plain words, for what the server calls a tool.
    static func plain(_ tool: String) -> String {
        let words = tool.replacingOccurrences(of: "ni_", with: "").replacingOccurrences(of: "_", with: " ").trimmingCharacters(in: .whitespaces)
        return words.prefix(1).uppercased() + words.dropFirst()
    }
}
