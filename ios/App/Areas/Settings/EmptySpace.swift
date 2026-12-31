import SwiftUI

/// Whether the space the person is in is only theirs, with nothing in it yet.
@MainActor
final class EmptySpaceCheck: ObservableObject {
    @Published private(set) var isEmpty = false

    /// Says so only once everything has answered: a read that failed is not an empty space.
    func look(messages: Int) async {
        #if DEBUG
        if PreviewServer.on { isEmpty = PreviewServer.value("-previewPage") == "PhPersonal"; return }
        #endif
        let space = WorkspaceService.shared.workspaceId
        isEmpty = false
        guard messages == 0, WorkspaceService.shared.workspaces.count > 1, let space else { return }
        guard let connected = try? await SettingsAPI.connections(), connected.isEmpty else { return }
        await TeamChatStore.shared.refresh()
        await NeedsYou.shared.refresh()
        guard space == WorkspaceService.shared.workspaceId, !Task.isCancelled, TeamChatStore.shared.hasLoaded, TeamChatStore.shared.memberList.count == 1,
              NeedsYou.shared.loaded, NeedsYou.shared.problem == nil, NeedsYou.shared.count == 0 else { return }
        isEmpty = true
    }
}

/// Home in a space of the person's own with nothing in it yet.
struct EmptySpace: View {
    @ObservedObject private var workspace = WorkspaceService.shared
    @State private var choosing = false
    @State private var moving = false

    private var others: [(id: UUID, name: String)] { workspace.workspaces.filter { $0.id != workspace.workspaceId }.map { ($0.id, $0.name) } }

    var body: some View {
        VStack(spacing: 0) {
            Text("Nothing here yet").font(.custom("NINotoSerif-Light", size: 30, relativeTo: .largeTitle)).multilineTextAlignment(.center).foregroundStyle(NI.foreground).accessibilityAddTraits(.isHeader)
            Text("This one is only yours. Connect your own mail, or just talk.").ni(.body).foregroundStyle(NI.quiet)
                .multilineTextAlignment(.center).frame(maxWidth: 280).padding(.top, 10).padding(.bottom, 24)
            Button("Connect your mail") { AppRouter.shared.open(.settings(.connected)) }.buttonStyle(.niSecond).fixedSize()
            Button(others.count == 1 ? "Back to \(others[0].name)" : "Change space") {
                if others.count == 1 { goBack(others[0].id) } else { choosing = true }
            }
            .buttonStyle(.niPlain).fixedSize(horizontal: false, vertical: true).disabled(moving).padding(.top, 8)
        }
        .frame(maxWidth: .infinity)
        .padding(.horizontal, 20).padding(.top, 120)
        .sheet(isPresented: $choosing) { SpacesSheet() }
    }

    private func goBack(_ id: UUID) {
        guard !iOSRecordingService.shared.holdsWords else { return Toasts.shared.show("Finish the recording first, or throw it away.") }
        moving = true
        Task {
            AgentCall.shared.stop()
            do {
                try await workspace.switchWorkspace(to: id)
                await NeedsYou.shared.refresh()
            } catch { Toasts.shared.show(AppAPI.words(error)) }
            moving = false
        }
    }
}
