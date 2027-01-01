import Foundation

/// What the agent changed in a draft, word by word.
enum ChangedWords {
    struct Run: Equatable { let text: String; let new: Bool }

    /// The new text in runs, each marked when its words weren't there before. Words that were only taken out leave no mark.
    static func runs(from old: String, to new: String) -> [Run] {
        let before = pieces(old), after = pieces(new)
        var fresh = Array(repeating: false, count: after.count)
        for change in after.map(\.word).difference(from: before.map(\.word)) {
            if case .insert(let at, _, _) = change { fresh[at] = true }
        }
        // One old word between two new ones reads as part of the change, as long as it is on the same line.
        for at in fresh.indices.dropFirst().dropLast() where !fresh[at] && fresh[at - 1] && fresh[at + 1] && !after[at - 1].space.contains("\n") && !after[at].space.contains("\n") { fresh[at] = true }
        var runs: [Run] = []
        func add(_ text: String, _ new: Bool) {
            guard !text.isEmpty else { return }
            if let last = runs.last, last.new == new { runs[runs.count - 1] = Run(text: last.text + text, new: new) } else { runs.append(Run(text: text, new: new)) }
        }
        add(String(new.prefix(while: \.isWhitespace)), false)
        for (at, piece) in after.enumerated() {
            add(piece.word, fresh[at])
            // The space between two new words is in the mark; the one after the last isn't, and neither is a new line.
            add(piece.space, fresh[at] && at + 1 < after.count && fresh[at + 1] && !piece.space.contains("\n"))
        }
        return runs
    }

    /// Each word with the space after it.
    private static func pieces(_ text: String) -> [(word: String, space: String)] {
        var found: [(word: String, space: String)] = []
        for character in text.drop(while: \.isWhitespace) {
            if character.isWhitespace { found[found.count - 1].space.append(character) }
            else if let last = found.last, last.space.isEmpty { found[found.count - 1].word.append(character) }
            else { found.append((String(character), "")) }
        }
        return found
    }
}

/// Which of several waiting drafts the agent's words are about.
enum DraftsNamed {
    /// The drafts in the order the words name them, and the ones not named after those, as they came.
    /// `named` says how many were.
    static func order(_ drafts: [EmailDraftCard], by words: String) -> (order: [Int], named: Int) {
        let said = plain(words)
        let places = drafts.map { place(of: $0, in: said) }
        let named = drafts.indices.filter { places[$0] != nil }.sorted { (places[$0]!, $0) < (places[$1]!, $1) }
        return (named + drafts.indices.filter { places[$0] == nil }, named.count)
    }

    private static func place(of draft: EmailDraftCard, in said: String) -> String.Index? {
        var names: [String] = []
        for one in draft.to.map(EmailDraftCard.split) {
            let halves = one.address.split(separator: "@").map(String.init)
            if let name = one.name { names += [name] + name.split(separator: " ").prefix(1).map(String.init) }
            names += halves.first.map { $0.split(whereSeparator: { ".+-_0123456789".contains($0) }).prefix(1).map(String.init) } ?? []
        }
        var subject = draft.subject
        while let cut = subject.range(of: #"^(re|fwd?|aw):\s*"#, options: [.regularExpression, .caseInsensitive]) { subject.removeSubrange(cut) }
        names.append(subject)
        return names.map(plain).filter { $0.trimmingCharacters(in: .whitespaces).count > 2 }.compactMap { said.range(of: $0)?.lowerBound }.min()
    }

    /// Lower case, with each word between single spaces, so "Ann" isn't found in "planned".
    private static func plain(_ text: String) -> String {
        " " + text.lowercased().split(whereSeparator: { !$0.isLetter && !$0.isNumber }).filter { $0 != "s" }.joined(separator: " ") + " "
    }
}
