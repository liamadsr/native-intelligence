import Foundation

/// How the chats from before are put in days, and what time stands beside each.
enum ChatRules {
    static func days<T>(_ chats: [T], at: (T) -> Date?, now: Date = .now, calendar: Calendar = .current) -> [(title: String, chats: [T])] {
        let sorted = chats.sorted { (at($0) ?? .distantPast) > (at($1) ?? .distantPast) }
        func back(_ chat: T) -> Int {
            guard let date = at(chat) else { return .max }
            return calendar.dateComponents([.day], from: calendar.startOfDay(for: date), to: calendar.startOfDay(for: now)).day ?? .max
        }
        let groups = [("Today", sorted.filter { back($0) <= 0 }), ("Yesterday", sorted.filter { back($0) == 1 }), ("Earlier", sorted.filter { back($0) > 1 })]
        return groups.filter { !$0.1.isEmpty }.map { (title: $0.0, chats: $0.1) }
    }

    /// Every word has to start a word of the name.
    static func matches(_ name: String, _ asked: String) -> Bool {
        let fold: (String) -> [String] = { $0.folding(options: [.caseInsensitive, .diacriticInsensitive], locale: nil).split { !$0.isLetter && !$0.isNumber }.map(String.init) }
        let words = fold(name)
        return fold(asked).allSatisfy { part in words.contains { $0.hasPrefix(part) } }
    }
}
