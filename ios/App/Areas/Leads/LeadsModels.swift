import UIKit

/// Someone who got in touch, as the list has them. The id is their contact's.
struct LeadRow: Decodable, Identifiable, Equatable {
    let id: String
    let fullName: String?
    let source: String?
    let request: String?
    /// yours, theirs, booked or closed
    let group: String?
    let waitingSince: String?
    let nextFollowupAt: String?
    let lastContactAt: String?
    let stage: String?
    let bookedFor: String?
    let bookedAt: String?

    var name: String { fullName.flatMap { $0.isEmpty ? nil : $0 } ?? "Someone new" }
}

struct LeadList: Decodable {
    let leads: [LeadRow]
}

struct LeadDetail: Decodable, Equatable {
    struct Reply: Decodable, Equatable {
        /// email, text, or copy: words to copy or to read on a call
        let kind: String?
        let draftId: String?
        let text: String?
        let to: String?
        let cc: String?
        let stale: Bool?
        /// Sent once, and nobody knows whether it arrived.
        let maybeSent: Bool?
        let needsInput: Bool?
    }
    struct Booking: Decodable, Equatable { let at: String?; let what: String? }
    struct Other: Decodable, Equatable { let id: String; let name: String?; let evidence: [String]? }
    struct Deal: Decodable, Equatable { let id: String; let name: String?; let stage: String?; let status: String?; let value: Double?; let currency: String? }
    struct Stage: Decodable, Equatable { let name: String; let kind: String }

    let source: String?
    let request: String?
    let group: String?
    let waitingSince: String?
    let lastContactAt: String?
    let lastSource: String?
    let answeredAt: String?
    let phone: String?
    let writing: Bool?
    let failed: String?
    let mine: Bool?
    let reply: Reply?
    let booking: Booking?
    let quote: String?
    let maybeSameAs: Other?
    let deal: Deal?
    let stages: [Stage]?
}

struct LeadAnswer: Decodable { let lead: LeadDetail? }

/// Replies on their way to a lead. The server sends at once, so the phone waits a few seconds first,
/// with Undo; leaving the page doesn't stop it.
@MainActor
final class LeadSends: ObservableObject {
    static let shared = LeadSends()
    static let undoSeconds: TimeInterval = 8

    /// The leads a reply is going to, by id.
    @Published private(set) var going: Set<String> = []
    /// Goes up when one has gone or failed, so the pages read again.
    @Published private(set) var settled = 0
    private var tasks: [String: Task<Void, Never>] = [:]
    private init() {}

    func send(_ reply: LeadDetail.Reply, to id: String, name: String) {
        guard going.insert(id).inserted else { return }
        let first = LeadWords.first(name), space = AppAPI.workspace
        // Leaving the app inside those seconds still lets it go.
        var hold = UIBackgroundTaskIdentifier.invalid
        hold = UIApplication.shared.beginBackgroundTask { UIApplication.shared.endBackgroundTask(hold); hold = .invalid }
        tasks[id] = Task {
            defer { UIApplication.shared.endBackgroundTask(hold); hold = .invalid }
            do { try await Task.sleep(for: .seconds(Self.undoSeconds)) } catch { return }
            // From here it can't be taken back.
            tasks[id] = nil
            var body: [String: Any] = ["draft_id": reply.draftId ?? NSNull(), "text": reply.text ?? ""]
            if reply.maybeSent == true { body["again"] = true }
            do {
                let _: AppAPI.Done = try await AppAPI.call("POST", "/api/account/leads/\(AppAPI.segment(id))/send", body: body, in: space)
                AgentCall.shared.note("The reply to \(name) was sent")
                Toasts.shared.show("Sent to \(first)")
            } catch { Toasts.shared.show(AppAPI.words(error), seconds: 7) }
            going.remove(id)
            settled += 1
            await NeedsYou.shared.refresh()
        }
        Toasts.shared.show("Going to \(first)", seconds: Self.undoSeconds) { [weak self] in self?.undo(id) }
    }

    func canUndo(_ id: String) -> Bool { tasks[id] != nil }

    func undo(_ id: String) {
        guard let task = tasks.removeValue(forKey: id) else { return Toasts.shared.show("It has already gone.") }
        task.cancel()
        going.remove(id)
        Toasts.shared.show("Taken back. It’s still here.")
    }
}
