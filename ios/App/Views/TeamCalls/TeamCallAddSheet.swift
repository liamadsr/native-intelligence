import SwiftUI

/// Bring someone in: everyone in the workspace, with Ring beside those who aren't in the call.
struct TeamCallAddSheet: View {
    let center: TeamCallCenter
    @ObservedObject var session: TeamCallSession
    @ObservedObject private var store = TeamChatStore.shared
    @ObservedObject private var writing = TeamCallWriting.shared
    /// Just rung, until the call's own row says so.
    @State private var asked: Set<String> = []
    @State private var problem: String?

    private struct Person: Identifiable {
        enum Standing { case ringing, free, declined, inCall }
        let id: String
        let name: String
        let standing: Standing
        var isGuest = false
    }

    private var everyone: [Person] {
        let row = session.callId.flatMap { writing.rows[$0] }
        let ringing = Set((row?.ringing ?? []).map { $0.lowercased() }).union(asked)
        let declined = Set((row?.declined ?? []).map { $0.lowercased() })
        let here = session.peers.filter { !$0.isLocal }
        let inCall = Set(here.map { $0.identity.lowercased() })
        let others = store.memberList.filter { $0.id != store.me && !inCall.contains($0.id.lowercased()) }.map { member in
            let id = member.id.lowercased()
            return Person(id: member.id, name: member.name, standing: ringing.contains(id) ? .ringing : declined.contains(id) ? .declined : .free)
        }
        return others.filter { $0.standing == .ringing } + others.filter { $0.standing != .ringing }
            + here.map { Person(id: $0.identity, name: $0.name, standing: .inCall, isGuest: $0.identity.hasPrefix("guest-")) }
    }

    var body: some View {
        let everyone = everyone
        NISheet {
            Text("Bring someone in").font(.ni(20, .semibold)).accessibilityAddTraits(.isHeader).padding(.bottom, 6)
            if let problem { Text(problem).ni(.small).foregroundStyle(NI.Ink.red).padding(.bottom, 4) }
            if everyone.isEmpty { Text("Nobody else is in this workspace yet.").ni(.body).foregroundStyle(NI.quiet).padding(.vertical, 12) }
            ForEach(everyone) { person in
                HStack(spacing: 12) {
                    NIRow(title: person.name, detail: detail(person), line: false) { TeamCallFace(id: person.id, name: person.name, size: 36) }
                    if person.standing == .ringing {
                        ProgressView().accessibilityHidden(true)
                    } else if person.standing != .inCall {
                        Button("Ring") { ring(person) }.buttonStyle(.niSmall(.second)).accessibilityLabel("Ring \(person.name)")
                    }
                }
                .overlay(alignment: .bottom) { if person.id != everyone.last?.id { NI.line.frame(height: 1) } }
            }
        }
    }

    private func detail(_ person: Person) -> Text? {
        switch person.standing {
        case .ringing: Text("Ringing")
        case .declined: Text("Can’t talk now")
        case .inCall: Text(person.isGuest ? "Guest, in the call" : "In the call")
        case .free: nil
        }
    }

    private func ring(_ person: Person) {
        let id = person.id.lowercased()
        problem = nil
        asked.insert(id)
        Task {
            let rung = await center.ring(memberIds: [person.id])
            if (rung ?? 0) > 0 {
                if let call = session.callId { await writing.read(call) }
            } else {
                let name = TeamCallText.first(person.name)
                problem = rung == nil ? "Couldn’t ring \(name). Try again." : "\(name) can’t be rung for this call right now."
            }
            asked.remove(id)
        }
    }
}
