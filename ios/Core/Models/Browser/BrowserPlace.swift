import Foundation

/// What the website says about the agent's browser.
struct BrowserState: Equatable {
    enum Status: String { case none, starting, running, stopping, stopped }
    var status: Status = .none
    /// The agent has a job in it now.
    var busy = false
    /// The person drives, here or on the website.
    var driving = false

    var isUp: Bool { status == .running || status == .starting }
}

/// Where the agent's browser is on the phone, and how it gets there. The full page is a page of the
/// app like any other; this is about the small window and the line that stands for it.
struct BrowserPlace: Equatable {
    enum Window: Equatable { case none, small, away }
    /// What the agent or the website rang about.
    enum Ring: String, CaseIterable {
        case show = "browser-show", hide = "browser-hide", changed = "computer-changed", driver = "driver-changed", up = "browser-up", down = "browser-down"
    }

    private(set) var window: Window = .none
    /// It came up because the agent began something, not because it was asked for: it goes again by itself.
    private(set) var byItself = false
    private(set) var state = BrowserState()

    /// How long a window that came by itself stays once the work is over.
    static let linger: TimeInterval = 30

    /// The line above the message box: only while there is something behind it.
    var line: Bool { window == .away && state.isUp && (state.busy || state.driving) }
    /// Nothing holds it any more, so it may go by itself.
    var mayLeave: Bool { window == .small && byItself && !state.busy && !state.driving }

    /// The website's latest word. A job that begins brings the window up, unless the person put it away, and the
    /// line says that they still drive, here after the app was closed or on the website.
    mutating func now(_ state: BrowserState) {
        self.state = state
        guard state.isUp else {
            // Put away counts for this stretch alone.
            if state.status != .stopping { window = byItself || window == .away ? .none : window }
            return
        }
        if state.busy, window == .none { window = .small; byItself = true }
        else if state.driving, window == .none { window = .away }
    }

    /// The agent asks for it to be seen.
    mutating func asked() { window = .small; byItself = false }

    /// The agent is done showing it. Never from under the person's hands.
    mutating func hidden() { if !state.driving { window = .none } }

    mutating func down() { window = .none; state = BrowserState(status: .stopped) }

    /// The x. The agent goes on.
    mutating func putAway() { window = .away }

    /// "Show it", the full page, or making it small again.
    mutating func shown() { window = .small; byItself = false }

    mutating func left() { if mayLeave { window = .none } }

    /// Whether a ring is about the space that is open. One that names none counts.
    static func isHere(_ named: String?, space: UUID?) -> Bool {
        guard let named, !named.isEmpty else { return true }
        return named.lowercased() == space?.uuidString.lowercased()
    }

    /// The person's own topic, the same one the website listens on.
    static func topic(person: UUID) -> String { "browser-cmd:\(person.uuidString.lowercased()):computer" }
}

/// Where the small window stands: at one side, and as high as it was left.
struct BrowserSpot: Equatable {
    var left = false
    /// How far above its lowest place.
    var up: Double = 0

    /// Let go after a drag: it goes to the side it is nearer to, and stays on the page.
    func dropped(x: Double, y: Double, width: Double, window: Double, room: Double) -> BrowserSpot {
        let start = left ? 0 : width - window
        let middle = start + x + window / 2
        return BrowserSpot(left: middle < width / 2, up: min(max(up - y, 0), max(room, 0)))
    }
}

/// The keys the browser understands, by the characters the phone's keyboard gives.
enum BrowserKeys {
    static let delete: UInt32 = 0xFF08, enter: UInt32 = 0xFF0D, tab: UInt32 = 0xFF09

    static func codes(_ text: String) -> [UInt32] {
        text.replacingOccurrences(of: "\r\n", with: "\n").unicodeScalars.compactMap { scalar in
            switch scalar.value {
            case 0x0A, 0x0D: enter
            case 0x09: tab
            case 0x20...0x7E, 0xA0...0xFF: scalar.value
            case 0..<0x20, 0x7F..<0xA0: nil
            default: 0x0100_0000 | scalar.value
            }
        }
    }
}
