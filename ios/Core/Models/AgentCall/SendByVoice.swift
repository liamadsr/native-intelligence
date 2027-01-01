import Foundation

/// Whether these words, and nothing else, end the call.
func meansGoodbye(_ spoken: String) -> Bool {
    var words = spokenWords(spoken)
    while let first = words.first, ["ok", "okay", "no", "great", "good", "thanks", "alright", "well"].contains(first), words.count > 1 { words.removeFirst() }
    while let last = words.last, ["thanks", "now", "then"].contains(last), words.count > 1 { words.removeLast() }
    return ["thats all", "that is all", "thatll be all", "thats it", "bye", "bye bye", "goodbye", "good bye", "end the call", "hang up", "end call"].contains(words.joined(separator: " "))
}

/// The rule for sending by voice. "Send it" is enough for people the person already writes to, and
/// the message waits a minute so it can be taken back. Someone new, or anything with money in it,
/// needs a press. When it can't be told, it needs a press.
enum SendByVoice {
    /// How long a message sent by voice waits before it goes.
    static let undoSeconds: TimeInterval = 60

    enum Decision: Equatable {
        case send
        case needsPress(Reason)
    }

    enum Reason: Equatable {
        /// Someone they haven't written to before: who.
        case newPerson(String)
        case money
        /// A bill, which is money too.
        case bill
        /// Who they write to couldn't be checked.
        case unchecked

        /// Under the card, beside the button.
        var why: String {
            switch self {
            case .newPerson(let name): "\(name) is new, so this needs your press."
            case .money: "There’s money in it, so this needs your press."
            case .bill: "There’s a bill in it, so this needs your press."
            case .unchecked: "I couldn’t check who this goes to, so it needs your press."
            }
        }

        /// Said out loud.
        var said: String {
            switch self {
            case .newPerson(let name): "You haven’t written to \(name) before. Press Send and it goes."
            case .money: "There’s money in this one. Press Send and it goes."
            case .bill: "There’s a bill in this one. Press Send and it goes."
            case .unchecked: "I couldn’t check who this goes to. Press Send and it goes."
            }
        }
    }

    private static let sendWords: Set<String> = [
        "send it", "send", "send that", "send this", "send the email", "send the message", "send the reply", "send it now",
        "send it off", "go ahead and send it", "go ahead send it", "you can send it", "please send it", "just send it", "thats good send it",
        "looks good send it", "perfect send it", "great send it", "good send it", "fine send it", "send it to them", "send it to her", "send it to him",
    ]
    private static let fillers: Set<String> = ["yes", "yeah", "yep", "yup", "ok", "okay", "sure", "um", "uh", "please", "alright", "right", "so", "now", "then", "and", "well", "oh"]

    /// Whether these words mean "send it", and nothing else: "don't send it", "send it tomorrow" and
    /// "say hi and send it" are for the agent, not for the button.
    static func means(_ spoken: String) -> Bool {
        var words = spokenWords(spoken)
        while let first = words.first, fillers.contains(first) { words.removeFirst() }
        while let last = words.last, fillers.contains(last), last != "now" { words.removeLast() }
        if words.last == "now", words.count > 2 { words.removeLast() }
        return sendWords.contains(words.joined(separator: " "))
    }

    /// Whether the text has an amount of money in it, or is about paying.
    static func hasMoney(_ text: String) -> Bool {
        let patterns = [
            #"[$€£¥₹₽₩₪₺₫฿]\s?\d"#, #"\d\s?[$€£¥₹₽₩₪₺₫฿]"#,
            #"\d[\d,.]*\s?((thousand|million|billion|hundred|grand|k|m|bn)\s+)?(dollars?|euros?|pounds?|bucks|cents|grand|francs?|rupees?|yen|pesos?|kronor|kroner|k\b)"#,
            #"\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\w+teen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|billion|grand|few|couple of)[\s-]+(dollars?|euros?|pounds?|bucks|cents|grand|francs?|rupees?|yen|pesos?)\b"#,
            #"\b(usd|eur|gbp|cad|aud|nzd|chf|jpy|inr|sek|nok|dkk|mxn|brl|sgd|hkd|zar)\s?\d|\d\s?(usd|eur|gbp|cad|aud|nzd|chf|jpy|inr|sek|nok|dkk|mxn|brl|sgd|hkd|zar)\b"#,
            #"\b(price|quote|cost|fee|charge|total|rate)[sd]?\b[^.\n]{0,40}\d"#,
            #"\b(invoices?|bills?|billed|pay|pays|paid|payments?|paying|refunds?|deposits?|wire|bank transfer|iban|routing number|account number|purchase orders?|credit card|card number)\b"#,
        ]
        return patterns.contains { text.range(of: $0, options: [.regularExpression, .caseInsensitive]) != nil }
    }

    /// - Parameters:
    ///   - recipients: everyone it goes to, copies included, by address, with the name to say.
    ///   - files: the names of what is attached.
    ///   - known: the addresses among them the person already writes to; nil when that couldn't be read.
    static func decide(recipients: [(address: String, name: String?)], subject: String, body: String, files: [String] = [], known: Set<String>?) -> Decision {
        let all = ([subject, body] + files).joined(separator: "\n")
        if all.range(of: #"(?i:\binvoices?\b)|\bbills?\b"#, options: .regularExpression) != nil { return .needsPress(.bill) }
        if hasMoney(all) { return .needsPress(.money) }
        guard let known, !recipients.isEmpty else { return .needsPress(.unchecked) }
        let known_ = Set(known.map { $0.lowercased() })
        if let new = recipients.first(where: { !known_.contains($0.address.lowercased()) }) {
            let name = new.name?.trimmingCharacters(in: .whitespaces) ?? ""
            return .needsPress(.newPerson(name.isEmpty ? new.address : String(name.split(separator: " ")[0])))
        }
        return .send
    }
}
