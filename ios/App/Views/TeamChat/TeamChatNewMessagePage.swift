import SwiftUI

/// Who a new message goes to: one field, and the people and channels that fit it. The one picked takes
/// this page's place, so Back from there goes to the list.
struct TeamChatNewMessagePage: View {
    @ObservedObject private var store = TeamChatStore.shown
    @State private var query = ""
    @State private var making = false
    @State private var working = false
    @FocusState private var typing: Bool

    private var words: String { query.trimmingCharacters(in: .whitespaces) }

    private var people: [TeamChatMember] {
        // The person themselves goes last: a note to self.
        store.memberList.filter { $0.displayName != nil && (words.isEmpty || TeamChatSearch.matches([$0.name], words)) }.sorted { a, b in a.id != store.me && b.id == store.me }
    }
    private var channels: [TeamChatChannel] {
        store.channels.filter { $0.kind == .channel && (words.isEmpty || TeamChatSearch.matches([$0.name, $0.topic], words)) }
    }

    var body: some View {
        NIPage("New message", leading: .close) {
            HStack(spacing: 10) {
                Text("To").font(.ni(16, .semibold)).foregroundStyle(NI.quiet).accessibilityHidden(true)
                TextField("", text: $query, prompt: Text("A name or a channel").foregroundStyle(NI.quiet))
                    .font(.ni(16)).foregroundStyle(NI.foreground).focused($typing).autocorrectionDisabled()
                    .accessibilityLabel("To")
            }
            .padding(.horizontal, 16).frame(minHeight: 46)
            .background(NI.muted, in: RoundedRectangle(cornerRadius: 23, style: .continuous))

            if !people.isEmpty {
                head("People")
                ForEach(people) { person in
                    Button { write(person) } label: {
                        NIRow(title: person.name, detail: person.id == store.me ? Text("You, for your own notes") : nil, minHeight: 56, line: false) { TeamChatAvatar(member: person, size: 36) }
                    }
                    .buttonStyle(.niPress)
                    .disabled(working)
                }
            }
            if !channels.isEmpty {
                head("Channels")
                ForEach(channels) { one in
                    Button { TeamChatRouter.shared.replace(with: .channel(id: one.id, focus: nil)) } label: {
                        NIRow(title: store.name(of: one), detail: one.topic.flatMap { $0.isEmpty ? nil : Text($0) }, minHeight: 56, line: false) { NIIcon("hash", size: 20).foregroundStyle(NI.quiet) }
                    }
                    .buttonStyle(.niPress)
                    .disabled(working)
                }
            }
            if people.isEmpty, channels.isEmpty { Text("Nobody and no channel called that.").ni(.body).foregroundStyle(NI.quiet).padding(.top, 24) }
            Button { making = true } label: {
                NIRow(title: "Make a channel", minHeight: 56, line: false) { NIIcon("plus", size: 20).foregroundStyle(NI.foreground) }
            }
            .buttonStyle(.niPress)
            .padding(.top, 18)
        }
        .sheet(isPresented: $making) { TeamChatNewChannelSheet(store: store) { TeamChatRouter.shared.replace(with: .channel(id: $0, focus: nil)) } }
        .task {
            #if DEBUG
            if PreviewServer.on { return }
            #endif
            if !store.hasLoaded { await store.refresh() }
            typing = true
        }
    }

    private func head(_ title: String) -> some View {
        Text(title).font(.ni(14, .semibold)).foregroundStyle(NI.quiet).padding(.top, 24).padding(.bottom, 4).accessibilityAddTraits(.isHeader)
    }

    private func write(_ person: TeamChatMember) {
        working = true
        Task {
            do { TeamChatRouter.shared.replace(with: .channel(id: try await store.openDM(with: person.id), focus: nil)) }
            catch { Toasts.shared.show(AppAPI.words(error)) }
            working = false
        }
    }
}
