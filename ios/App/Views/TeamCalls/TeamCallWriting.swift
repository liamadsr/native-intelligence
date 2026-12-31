import Combine
import Foundation
import Supabase
import SwiftUI

/// Whether calls are written down, as the server says it. The call's own row says so (read as the
/// person, under the database's rules); nothing in the app may claim it otherwise.
@MainActor
final class TeamCallWriting: ObservableObject {
    static let shared = TeamCallWriting()

    @Published private(set) var rows: [String: TeamCallRow] = [:]
    /// Why a call's words aren't being written right now, by the call.
    @Published private(set) var trouble: [String: String] = [:]

    private var wanted: Set<String> = []
    private var reading: Task<Void, Never>?
    private var live: AnyCancellable?
    private var isPreview = false

    private init() {
        live = TeamChatStore.shared.events.sink { [weak self] event in
            guard case let .call(call) = event, let self, self.rows[call.id.lowercased()] != nil else { return }
            self.want(call.id, again: true)
        }
    }

    /// Read soon, many at once: a conversation can hold many calls.
    func want(_ callId: String, again: Bool = false) {
        let id = callId.lowercased()
        guard !isPreview, again || rows[id] == nil else { return }
        wanted.insert(id)
        guard reading == nil else { return }
        reading = Task {
            try? await Task.sleep(for: .milliseconds(80))
            let ids = Array(wanted)
            wanted = []
            reading = nil
            let read: [TeamCallRow]? = try? await SupabaseManager.shared.client.from("team_call")
                .select(TeamCallRow.columns).in("id", values: ids).execute().value
            for row in read ?? [] { rows[row.id.lowercased()] = row }
        }
    }

    /// Read now.
    @discardableResult
    func read(_ callId: String) async -> TeamCallRow? {
        let id = callId.lowercased()
        if isPreview { return rows[id] }
        let read: [TeamCallRow]? = try? await SupabaseManager.shared.client.from("team_call")
            .select(TeamCallRow.columns).eq("id", value: id).limit(1).execute().value
        guard let row = read?.first else { return nil }
        if rows[id] != row { rows[id] = row }
        return row
    }

    /// The call going on in a conversation, if any.
    func live(in channelId: String) async -> TeamCallRow? {
        if isPreview { return nil }
        let read: [TeamCallRow]? = try? await SupabaseManager.shared.client.from("team_call")
            .select(TeamCallRow.columns).eq("channel_id", value: channelId.lowercased()).eq("status", value: "live").limit(1).execute().value
        guard let row = read?.first else { return nil }
        rows[row.id.lowercased()] = row
        return row
    }

    /// Follows the call the person is in, until cancelled. The database tells of changes; the slow
    /// look is for a call in another workspace, and for the note taker's health.
    func follow(_ callId: String) async {
        struct Health: Decodable { let feed_state: String? }
        let id = callId.lowercased()
        while !Task.isCancelled {
            let row = await read(id)
            if !isPreview, row?.notes == true, let capture = row?.captureId {
                let read: [Health]? = try? await SupabaseManager.shared.client.from("team_call_live_notes")
                    .select("feed_state").eq("capture_id", value: capture).limit(1).execute().value
                if let read, trouble[id] != read.first?.feed_state { trouble[id] = read.first?.feed_state }
            }
            try? await Task.sleep(for: .seconds(row?.captureId == nil ? 5 : 15))
        }
    }

    /// The agent is in the call, writing it down.
    func isWriting(_ callId: String?) -> Bool {
        guard let id = callId?.lowercased(), let row = rows[id] else { return false }
        return row.isWriting(byRecorder: TeamCallCenter.shared.liveNotes, trouble: trouble[id])
    }

    #if DEBUG
    func setPreview(_ rows: [TeamCallRow]) {
        isPreview = true
        self.rows = Dictionary(rows.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
    }
    #endif
}

/// Into a call from a conversation. A call that is written down or recorded says so first.
@MainActor
enum TeamCallJoining {
    /// - Parameter callId: the call to join; nil starts one, or joins the one going on there.
    static func go(channelId: String, callId: String? = nil, kind: TeamChatChannelKind, label: String) async {
        let calls = TeamCallCenter.shared
        let here = calls.session.map { callId == nil ? $0.channelId == channelId.lowercased() : $0.callId == callId?.lowercased() } ?? false
        if !here {
            let row = if let callId { await TeamCallWriting.shared.read(callId) } else { await TeamCallWriting.shared.live(in: channelId) }
            if let row, let told = TeamCallText.told(row, agent: TeamChatStore.shared.agentName) {
                calls.confirming = TeamCallConfirm(channelId: channelId, callId: row.id, kind: kind, label: label, line: told.title)
                return
            }
        }
        await calls.call(channelId: channelId, callId: callId, kind: kind, label: label)
    }
}

/// Before a call that is written down: what the person is told, and their choice.
struct iOSTeamCallTold: View {
    @ObservedObject var center: TeamCallCenter
    let call: TeamCallConfirm
    @ObservedObject private var writing = TeamCallWriting.shared

    private var words: (title: String, detail: String) {
        writing.rows[call.callId.lowercased()].flatMap { TeamCallText.told($0, agent: TeamChatStore.shared.agentName) }
            ?? (call.line, "Everyone in it is told.")
    }

    var body: some View {
        ZStack {
            Color.black.opacity(0.36).ignoresSafeArea()
                .onTapGesture { center.confirming = nil }
                .accessibilityHidden(true)
            VStack(spacing: 0) {
                Text(words.title).ni(.bar).padding(.top, 22).padding(.horizontal, 20).accessibilityAddTraits(.isHeader)
                Text(words.detail).ni(.small).padding(.top, 6).padding(.horizontal, 20).padding(.bottom, 18)
                NI.line.frame(height: 1)
                HStack(spacing: 0) {
                    choice("Not now", .regular) { center.confirming = nil }
                    NI.line.frame(width: 1)
                    choice("Join", .semibold) { Task { await center.confirmJoin() } }
                }
                .fixedSize(horizontal: false, vertical: true)
            }
            .multilineTextAlignment(.center)
            .foregroundStyle(NI.foreground)
            .frame(width: 290)
            .clipShape(RoundedRectangle(cornerRadius: 26, style: .continuous))
            .niRaised(RoundedRectangle(cornerRadius: 26, style: .continuous))
            .accessibilityAddTraits(.isModal)
            .accessibilityAction(.escape) { center.confirming = nil }
        }
    }

    private func choice(_ name: String, _ weight: Font.Weight, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(name).font(.ni(17, weight)).foregroundStyle(NI.selectedInk)
                .frame(maxWidth: .infinity, minHeight: 48).contentShape(Rectangle())
        }
        .buttonStyle(.niPress)
    }
}
