import Foundation

/// What the server says of a call beyond who is in it: whether it is written down or recorded, who
/// is being rung, and who said no. `TeamCallWriting` reads it.
struct TeamCallRow: Decodable, Equatable {
    let id: String
    var status: String?
    var notes: Bool?
    var notesState: String?
    var captureId: String?
    /// The server's own words: off, starting, on, saved, failed.
    var recording: String?
    var ringing: [String]?
    var declined: [String]?

    enum CodingKeys: String, CodingKey {
        case id, status, notes, recording, ringing, declined
        case notesState = "notes_state"
        case captureId = "capture_id"
    }

    static let columns = "id, status, notes, notes_state, capture_id, recording, ringing, declined"

    var isRecording: Bool { recording == "on" || recording == "starting" }

    /// Whether the agent really writes the call down now. Where the call recorder does it, only once it
    /// is in the call (it makes the capture then) and hears it; otherwise from when notes are on.
    func isWriting(byRecorder: Bool, trouble: String?) -> Bool {
        guard notes == true, trouble == nil else { return false }
        return !byRecorder || captureId != nil
    }

    /// The call is over and its notes are there to read.
    var wasWrittenDown: Bool { notesState == "ready" && captureId != nil }
}

/// The words of a call, on its page, in its bar and in the conversation.
enum TeamCallText {
    /// "#deliveries" as the design writes it.
    static func title(_ label: String) -> String {
        label.hasPrefix("#") && !label.hasPrefix("# ") ? "# " + label.dropFirst() : label
    }

    static func first(_ name: String) -> String {
        let clean = name.trimmingCharacters(in: .whitespaces)
        if clean.isEmpty || clean == "A teammate" { return "A teammate" }
        return clean.split(separator: " ").first.map(String.init) ?? clean
    }

    /// "Theo", "Theo and Lena", "You, Theo and Lena", "Theo, Lena and 3 others".
    static func list(_ names: [String]) -> String {
        switch names.count {
        case 0: ""
        case 1: names[0]
        case 2, 3: names.dropLast().joined(separator: ", ") + " and " + names.last!
        default: names.prefix(2).joined(separator: ", ") + " and \(names.count - 2) others"
        }
    }

    /// The line under the call's name: its clock, or why there is none.
    /// - Parameter ringing: first names of who is being rung; nil until the server has said.
    static func status(_ state: TeamCallSessionState, alone: Bool, isDM: Bool, ringing: [String]?, now: Date) -> String {
        switch state.connection {
        case .connecting: return "Connecting"
        case .reconnecting: return "Connecting again"
        case let .ended(why): return why.line ?? "The call is over"
        case .connected:
            if state.held { return "On hold" }
            guard alone else { return TeamCallWords.clock(state.elapsed(now: now)) }
            guard let ringing else { return "Calling" }
            if !ringing.isEmpty { return "Ringing " + list(ringing) }
            return isDM ? "Nobody has answered" : "Nobody else is here yet"
        }
    }

    /// Who rings, and where from. A ring CallKit couldn't show carries both in its name ("Theo Park · #deliveries").
    static func ring(name: String, isChannel: Bool, channel: String?) -> (who: String, line: String) {
        if let cut = name.range(of: " · #", options: .backwards) {
            return (String(name[..<cut.lowerBound]), "Calling you from \(name[cut.upperBound...])")
        }
        guard isChannel, let channel, !channel.isEmpty else { return (name, "Calling you") }
        return (name, "Calling you from \(channel)")
    }

    /// What a person reads before they join a call that is written down or recorded; nil for any other.
    static func told(_ row: TeamCallRow, agent: String) -> (title: String, detail: String)? {
        let notes = row.notes == true
        guard notes || row.isRecording else { return nil }
        if !row.isRecording { return ("This call is being written down", "\(agent) writes it down for everyone in it.") }
        let what = notes ? "\(agent) writes it down for everyone in it." : "Its sound and video are kept for everyone in it."
        return ("This call is being recorded", what + " People are told before they join.")
    }
}

/// A call's message in the conversation, in words.
struct TeamCallCardText: Equatable {
    enum Kind: Equatable { case live, over, missed, unanswered }
    let kind: Kind
    let title: String
    let detail: String
    /// The button, where there is one.
    var action: String?

    /// - Parameters:
    ///   - author: who wrote the message, for a call that isn't read yet.
    ///   - names: a member's name.
    ///   - writer: the agent that wrote the call down, when it did.
    static func of(_ card: TeamCallCard, view: TeamCallView?, author: String?, me: String?, writer: String?, names: (String) -> String) -> TeamCallCardText {
        switch card {
        case let .live(people, here):
            let mine = people.contains { $0 == me } || here
            let others = people.filter { $0 != me }.map { TeamCallText.first(names($0)) }
            let line = TeamCallText.list((mine ? ["You"] : []) + others)
            return .init(kind: .live, title: "In a call now", detail: line.isEmpty ? "Nobody is in it yet" : line, action: here ? "Open" : "Join")
        case .ended("Missed call"):
            let starter = view?.call.startedBy ?? author
            let who = starter.map { TeamCallText.first(names($0)) } ?? "A teammate"
            // The call can stay open after its ring stopped, so never say it rang for longer than a ring does.
            let rang = view?.call.durationSeconds.map { min($0, 40) }.flatMap { $0 > 0 ? " for \($0) \($0 == 1 ? "second" : "seconds")" : nil }
            if starter != nil, starter == me {
                return .init(kind: .unanswered, title: "Nobody answered", detail: rang.map { "You rang\($0)" } ?? "You called", action: "Call again")
            }
            if let me, view?.call.declined.contains(me) == true {
                return .init(kind: .over, title: "You declined a call", detail: "\(who) called", action: "Call back")
            }
            return .init(kind: .missed, title: "You missed a call", detail: rang.map { "\(who) rang\($0)" } ?? "\(who) called", action: "Call back")
        case let .ended(line):
            let parts = line.components(separatedBy: " · ").dropFirst()
            var detail = parts.joined(separator: ", ")
            detail = detail.prefix(1).uppercased() + detail.dropFirst()
            if let writer { detail += (detail.isEmpty ? "" : ". ") + "\(writer) wrote it down." }
            return .init(kind: .over, title: "The call is over", detail: detail.isEmpty ? "Nobody joined" : detail)
        }
    }
}

/// How close somebody looks at a shared screen, and where.
struct TeamCallZoom: Equatable {
    static let most = 5.0
    private(set) var scale = 1.0
    /// How far the picture's middle is from the middle of its frame.
    private(set) var x = 0.0
    private(set) var y = 0.0

    var isClose: Bool { scale > 1.01 }

    /// Closer or further, keeping what is under the fingers there. `px`, `py`: from the middle of the frame.
    mutating func zoom(to wanted: Double, px: Double, py: Double, width: Double, height: Double) {
        let next = min(max(wanted, 1), Self.most)
        let by = next / scale
        x = px - (px - x) * by
        y = py - (py - y) * by
        scale = next
        keepInside(width: width, height: height)
    }

    mutating func move(toX: Double, y toY: Double, width: Double, height: Double) {
        x = toX
        y = toY
        keepInside(width: width, height: height)
    }

    private mutating func keepInside(width: Double, height: Double) {
        let mx = max(0, (scale - 1) * width / 2), my = max(0, (scale - 1) * height / 2)
        x = min(max(x, -mx), mx)
        y = min(max(y, -my), my)
    }
}
