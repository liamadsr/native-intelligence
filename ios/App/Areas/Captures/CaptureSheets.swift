import SwiftUI

/// Who gets a capture's notes: the people it was with by email, the team in team chat, or anyone by a link.
struct ShareCaptureSheet: View {
    let capture: Note
    @ObservedObject private var people = SpacePeople.shared
    @StateObject private var mail = HeldDraft()
    @Environment(\.dismiss) private var dismiss
    @State private var busy = false
    @State private var writing = false

    private var outside: [MeetingParticipant] {
        let team = Set(people.people.compactMap { $0.email?.lowercased() })
        let me = SupabaseManager.shared.currentUser?.email?.lowercased()
        return capture.participants.filter { person in
            guard let address = person.email?.lowercased(), address.contains("@") else { return false }
            return address != me && !team.contains(address)
        }
    }

    var body: some View {
        NISheet {
            Text(mail.card == nil ? "Who gets it?" : "Send the notes?").font(.ni(20, .semibold)).tracking(-0.4)
                .padding(.top, 4).padding(.bottom, 8).accessibilityAddTraits(.isHeader)
            if let card = mail.card { letter(CardActions.shared.shown(card)) } else { list }
        }
        .disabled(busy)
        .task { await people.load() }
        .sheet(isPresented: $writing) { if let card = mail.card { DraftEditor(draft: CardActions.shared.shown(card)) } }
    }

    @ViewBuilder private var list: some View {
        ForEach(outside) { person in row(person.name ?? person.email ?? "", "By email") { await write(to: person) } }
        ForEach(people.others) { person in row(person.name, "In team chat") { await tell(person) } }
        Button { Task { await copy() } } label: { NIRow(title: "Copy a link") { NIIcon("link", size: 22).frame(width: 36) } }.buttonStyle(.niPress)
    }

    private func row(_ name: String, _ how: String, action: @escaping () async -> Void) -> some View {
        Button { Task { await action() } } label: { NIRow(title: name, detail: Text(how)) { NIAvatar(name: name, size: 36) } }.buttonStyle(.niPress)
    }

    /// Shown before it goes: it leaves the space, to somebody outside it.
    @ViewBuilder private func letter(_ card: EmailDraftCard) -> some View {
        MailWords(draft: card, from: mail.from?.accountEmail)
        HStack(spacing: 10) {
            Button("Edit") { writing = true }.buttonStyle(.niSecond)
            Button("Send") { Task { if await mail.send() { dismiss() } } }.buttonStyle(.niPrimary).disabled(mail.sending)
        }
        .padding(.top, 14)
    }

    // MARK: - Doing it

    private struct Shared: Decodable {
        let share: Share
        struct Share: Decodable { let shareUrl: String? }
    }

    /// A page with the notes, and not the words, that anyone with the link can read.
    private func link() async -> String? {
        do {
            let answer: Shared = try await AppAPI.call("POST", "/api/account/shares", body: ["shareable_type": "capture", "shareable_id": capture.id.uuidString.lowercased(),
                                                                                             "share_type": "link", "show_transcript": false, "show_ai_summary": true])
            if let link = answer.share.shareUrl { return link }
            Toasts.shared.show("The link couldn’t be made. Try again.")
        } catch { Toasts.shared.show(AppAPI.words(error)) }
        return nil
    }

    private func copy() async {
        busy = true
        defer { busy = false }
        guard let link = await link() else { return }
        UIPasteboard.general.string = link
        dismiss()
        Toasts.shared.show("Link copied. Anyone who has it can read the notes.")
    }

    private func write(to person: MeetingParticipant) async {
        busy = true
        defer { busy = false }
        guard let address = person.email, let link = await link() else { return }
        let name = person.name.flatMap { $0.isEmpty ? nil : $0 }
        let first = name?.split(separator: " ").first.map(String.init)
        let me = SupabaseManager.shared.personName.split(separator: " ").first.map(String.init) ?? ""
        await mail.compose(EmailDraftCard(draftID: "share-\(UUID().uuidString)", threadID: "", subject: "Notes: \(capture.title)", to: [name.map { "\($0) <\(address)>" } ?? address], cc: [], bcc: [],
                                          body: "Hi\(first.map { " \($0)" } ?? ""),\n\nHere are the notes from our meeting: \(link)\n\n\(me)", isReply: false))
    }

    private func tell(_ person: SpacePeople.Person) async {
        busy = true
        defer { busy = false }
        guard let link = await link() else { return }
        if await person.tell("Notes from “\(capture.title)”: \(link)") { dismiss() }
    }
}

extension SpacePeople.Person {
    /// A message to them in team chat, with Undo.
    @MainActor func tell(_ words: String) async -> Bool {
        do {
            let channel = try await TeamChatAPI.shared.openDM(memberId: id)
            let sent = try await TeamChatAPI.shared.post(TeamChatPendingSend(clientId: UUID().uuidString.lowercased(), channelId: channel, threadRootId: nil, body: words,
                                                                           mentions: [], mentionsAgent: false, attachments: [], createdAt: Date().formatted(.iso8601)))
            Toasts.shared.show("\(first) has it") {
                do { try await TeamChatAPI.shared.delete(messageId: sent.id) } catch { Toasts.shared.show(AppAPI.words(error)) }
            }
            return true
        } catch { Toasts.shared.show(AppAPI.words(error)); return false }
    }
}

/// The three dots of a capture.
struct CaptureMoreSheet: View {
    enum Next { case rename, project }
    let capture: Note
    let then: (Next) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var sound: CaptureSound.File?
    @State private var saved: URL?
    @State private var saving = false

    var body: some View {
        NISheet {
            NISheetRow(icon: "pencil", title: "Rename it") { dismiss(); then(.rename) }
            // The projects at hand are this space’s, not the one it was recorded in.
            if NotesState(capture) != .elsewhere { NISheetRow(icon: "folder", title: "Put it in a project") { dismiss(); then(.project) } }
            if let sound {
                NISheetRow(icon: "download", title: saving ? "Getting it" : "Save the recording to this phone") { Task { await save(sound) } }.disabled(saving)
            }
            NISheetRow(icon: "trash-2", title: "Delete it") {
                Task {
                    guard await CaptureStore.shared.putAway(capture) else { return }
                    dismiss()
                    AppRouter.shared.back()
                }
            }
        }
        .task { sound = await CaptureSound.file(of: capture.id) }
        .fileMover(isPresented: Binding { saved != nil } set: { if !$0 { saved = nil } }, file: saved) { result in
            if case .success = result { dismiss(); Toasts.shared.show("Saved to Files") }
        }
    }

    private func save(_ file: CaptureSound.File) async {
        saving = true
        defer { saving = false }
        do {
            guard let link = try await CaptureSound.link(file, of: capture.id, as: "download") else { return }
            let (temporary, answer) = try await URLSession.shared.download(from: link)
            guard (answer as? HTTPURLResponse)?.statusCode == 200 else { return Toasts.shared.show("The recording couldn’t be fetched. Try again.") }
            let name = answer.suggestedFilename ?? "recording.m4a"
            let place = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString, directoryHint: .isDirectory)
            try FileManager.default.createDirectory(at: place, withIntermediateDirectories: true)
            let ready = place.appending(path: (name as NSString).lastPathComponent)
            try FileManager.default.moveItem(at: temporary, to: ready)
            saved = ready
        } catch { Toasts.shared.show(AppAPI.words(error)) }
    }
}

struct RenameCaptureSheet: View {
    let capture: Note
    let done: (Note) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var title: String
    @State private var busy = false

    init(capture: Note, done: @escaping (Note) -> Void) {
        self.capture = capture
        self.done = done
        _title = State(initialValue: capture.title)
    }

    var body: some View {
        NISheet {
            NIField(label: "Its name", text: $title)
            Button("Rename it") {
                busy = true
                Task {
                    if let renamed = await CaptureStore.shared.rename(capture, to: title.trimmingCharacters(in: .whitespacesAndNewlines)) { done(renamed); dismiss() }
                    busy = false
                }
            }
            .buttonStyle(.niPrimary)
            .disabled(busy || title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            .padding(.top, 14)
        }
    }
}

/// Which project.
struct ProjectSheet: View {
    let pick: (ProjectRow) -> Void
    @ObservedObject private var projects = ProjectStore.shared
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NISheet {
            Text("Which project?").font(.ni(20, .semibold)).tracking(-0.4).padding(.top, 4).padding(.bottom, 8).accessibilityAddTraits(.isHeader)
            ForEach(projects.open) { project in NISheetRow(icon: "folder", title: project.name) { pick(project); dismiss() } }
            if projects.open.isEmpty {
                if projects.loaded || projects.problem != nil { Text(projects.problem ?? "There are no projects yet.").ni(.sub).foregroundStyle(NI.quiet).padding(.vertical, 12) }
                else { ProgressView().frame(maxWidth: .infinity).padding(.vertical, 20) }
            }
        }
        .task { await projects.refresh() }
    }
}
